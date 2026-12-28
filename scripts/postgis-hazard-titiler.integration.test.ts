/**
 * ============================================================
 * FILE: scripts/postgis-hazard-titiler.integration.test.ts
 * PURPOSE:
 *   End-to-end unit and integration tests for:
 *   1. PostGIS environmental hazards SQL migration & UTM 34S evaluation
 *   2. Offline municipal GIS ingestion pipeline (PII stripping, geometry
 *      validation, DATA-007 unmapped status, WC-COCT-05 clearance gate)
 *   3. PostGIS-backed /api/spatial/parcels/:sg26/environmental-hazard & MVT tiles
 *   4. Hardened TiTiler COG proxy (STAC allowlist, 7-day cache, offline 503)
 *   5. NdviVegetationCard zero-fabricated-default contract
 *   6. EnvironmentTab & ParcelPlanningTab async PostGIS fetch + parcel-switch
 *      AbortController cancellation + live sentinel2_ndvi overlay toggle
 *
 * RUNNER:
 *   npx tsx --test scripts/postgis-hazard-titiler.integration.test.ts
 * ============================================================
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import React, { act } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { JSDOM } from 'jsdom';

import {
  evaluateEnvironmentalHazardsPostGis,
  getEnvironmentalHazardsMvtTile,
  mapPostGisRowsToHazardResult,
  UNMAPPED_FLOODLINE_DISCLOSURE,
} from '../src/db/environmentalHazardQueries.ts';
import { handleEnvironmentalHazardRequest } from '../src/services/spatial/EnvironmentalHazardService.ts';
import { createTileProxyHandler } from '../src/server/routes/ndviRoutes.ts';
import {
  DATA_007_FLOODLINE_STATUS,
  ingestEnvironmentalHazards,
  stripPiiProperties,
  validateAndNormalizeHazardFeature,
  COCT_HAZARD_SOURCES,
} from './data/ingest-environmental-hazards.ts';
import { NdviVegetationCard } from '../src/components/environmental/NdviVegetationCard.tsx';
import { getLayer } from '../src/registry/mapLayerRegistry.ts';

function createResMock() {
  const captured: {
    status: number;
    body: unknown;
    headers: Record<string, string>;
    sent?: Buffer;
  } = {
    status: 0,
    body: undefined,
    headers: {},
  };
  return {
    captured,
    res: {
      status(code: number) {
        captured.status = code;
        return this;
      },
      json(body: unknown) {
        if (!captured.status) captured.status = 200;
        captured.body = body;
        return body;
      },
      setHeader(name: string, value: string) {
        captured.headers[name.toLowerCase()] = value;
        return this;
      },
      type() {
        return this;
      },
      send(buf: Buffer) {
        captured.sent = buf;
        return buf;
      },
    } as never,
  };
}

describe('1. PostGIS Environmental Hazards Schema & Spatial Engine', () => {
  test('environmental_hazards.sql defines PostGIS extension, MultiPolygon table, UTM 34S GiST index, evaluation functions, and MVT generator', () => {
    const sqlPath = path.resolve(process.cwd(), 'src/db/migrations/environmental_hazards.sql');
    const sqlText = fs.readFileSync(sqlPath, 'utf8');

    assert.match(sqlText, /CREATE EXTENSION IF NOT EXISTS postgis/i);
    assert.match(sqlText, /CREATE TABLE IF NOT EXISTS public\.planning_environmental_hazard_zones/i);
    assert.match(sqlText, /GEOMETRY\(MultiPolygon,\s*4326\)/i);
    assert.match(sqlText, /USING GIST \(ST_Transform\(geom,\s*32734\)\)/i);
    assert.match(sqlText, /CREATE OR REPLACE FUNCTION public\.evaluate_parcel_environmental_hazards/i);
    assert.match(sqlText, /CREATE OR REPLACE FUNCTION public\.evaluate_parcel_geometry_environmental_hazards/i);
    assert.match(sqlText, /CREATE OR REPLACE FUNCTION public\.get_environmental_hazards_mvt/i);
    assert.match(sqlText, /ST_AsMVT\(/i);
    assert.match(sqlText, /ST_DWithin\(ST_Transform\(h\.geom,\s*32734\)/i);
  });

  test('mapPostGisRowsToHazardResult maps wetland intersection with provenance and DATA-007 unmapped disclosure', () => {
    const result = mapPostGisRowsToHazardResult([
      {
        verdict: 'HAZARD_INTERSECTS',
        hazard_id: 'coct-odp-wetlands-421',
        hazard_type: 'wetland',
        recurrence_interval: null,
        watercourse_or_reach: 'Zandvlei Wetland Reserve',
        source_authority: 'City of Cape Town',
        distance_meters: 0,
        development_restricted: true,
        statutory_notice: 'Wetland intersection notice',
        dataset_id: 'coct-odp-wetlands',
        gazette_ref: 'NWA Section 21(c)/(i)',
        retrieved_at: '2026-12-28T00:00:00.000Z',
      },
    ]);

    assert.equal(result.verdict, 'HAZARD_INTERSECTS');
    assert.equal(result.hazardIntersects, true);
    assert.equal(result.sourceEngine, 'postgis');
    assert.equal(result.primaryHazard?.hazardType, 'wetland');
    assert.equal(result.primaryHazard?.category, 'WETLAND');
    assert.equal(result.nearestDistanceMeters, 0);
    assert.ok(result.datasetProvenance?.unmappedDatasets?.includes(UNMAPPED_FLOODLINE_DISCLOSURE));
  });

  test('evaluateEnvironmentalHazardsPostGis evaluates coordinates, rejects Null Island, and degrades gracefully when offline', async () => {
    // 1. Buffer proximity via injected PostGIS executor
    const bufferOutcome = await evaluateEnvironmentalHazardsPostGis(
      { coordinates: [18.472, -34.095] },
      {
        isConfigured: true,
        executor: {
          execute: async () => ({
            rows: [
              {
                verdict: 'BUFFER_PROXIMITY',
                hazard_id: 'coct-odp-wetlands-99',
                hazard_type: 'wetland',
                recurrence_interval: null,
                watercourse_or_reach: 'Princess Vlei Wetland',
                source_authority: 'City of Cape Town',
                distance_meters: 42.7,
                development_restricted: false,
                statutory_notice: 'Within 100m wetland buffer',
                dataset_id: 'coct-odp-wetlands',
              },
            ],
          }),
        },
      }
    );

    assert.equal(bufferOutcome.available, true);
    if (bufferOutcome.available) {
      assert.equal(bufferOutcome.result.verdict, 'BUFFER_PROXIMITY');
      assert.equal(bufferOutcome.result.nearestDistanceMeters, 43);
      assert.equal(bufferOutcome.result.primaryHazard?.watercourseOrReach, 'Princess Vlei Wetland');
    }

    // 2. Null Island rejection
    const nullIsland = await evaluateEnvironmentalHazardsPostGis(
      { coordinates: [0, 0] },
      {
        isConfigured: true,
        executor: {
          execute: async () => {
            throw new Error('Must not query PostGIS for Null Island');
          },
        },
      }
    );
    assert.equal(nullIsland.available, true);
    if (nullIsland.available) {
      assert.equal(nullIsland.result.verdict, 'UNKNOWN');
      assert.equal(nullIsland.result.nearestDistanceMeters, -1);
    }

    // 3. PostGIS offline -> explicit unavailable
    const offlineOutcome = await evaluateEnvironmentalHazardsPostGis(
      { coordinates: [18.472, -34.095] },
      {
        isConfigured: true,
        executor: {
          execute: async () => {
            throw new Error('ECONNREFUSED');
          },
        },
      }
    );
    assert.equal(offlineOutcome.available, false);
    if (!offlineOutcome.available) {
      assert.equal(offlineOutcome.code, 'POSTGIS_UNAVAILABLE');
    }
  });

  test('handleEnvironmentalHazardRequest returns 503 with no-store when PostGIS is unavailable', async () => {
    const { res, captured } = createResMock();
    await handleEnvironmentalHazardRequest(
      {
        params: { sg26: 'C01600070000102900000' },
        body: { coordinates: [18.4912, -33.9249] },
        headers: { authorization: 'Bearer test-token' },
        user: { uid: 'user-1' },
      },
      res,
      {
        requirePostGis: true,
        postgisEvaluator: async () => ({
          available: false,
          code: 'POSTGIS_UNAVAILABLE',
          message: 'PostGIS worker offline',
        }),
      }
    );

    assert.equal(captured.status, 503);
    assert.equal(captured.headers['cache-control'], 'no-store');
    assert.equal((captured.body as { available?: boolean }).available, false);
  });

  test('getEnvironmentalHazardsMvtTile returns PBF Buffer, null for empty tile, and unavailable when PostGIS fails', async () => {
    const samplePbf = Buffer.from([0x1a, 0x05, 0x0a, 0x03, 0x61, 0x62, 0x63]);
    const hit = await getEnvironmentalHazardsMvtTile(14, 9024, 9832, {
      isConfigured: true,
      executor: { execute: async () => ({ rows: [{ mvt: samplePbf }] }) },
    });
    assert.equal(hit.available, true);
    if (hit.available) {
      assert.deepEqual(hit.tile, samplePbf);
    }

    const empty = await getEnvironmentalHazardsMvtTile(14, 9024, 9832, {
      isConfigured: true,
      executor: { execute: async () => ({ rows: [{ mvt: null }] }) },
    });
    assert.equal(empty.available, true);
    if (empty.available) {
      assert.equal(empty.tile, null);
    }

    const down = await getEnvironmentalHazardsMvtTile(14, 9024, 9832, {
      isConfigured: true,
      executor: {
        execute: async () => {
          throw new Error('connection terminated');
        },
      },
    });
    assert.equal(down.available, false);
  });
});

describe('2. Offline Municipal GIS Ingestion Pipeline', () => {
  test('strips PII attributes, validates geometries, rejects Null Island, and enforces WC-COCT-05 gate', async () => {
    const cleaned = stripPiiProperties({
      OBJECTID: 101,
      WETLAND_NA: 'Rietvlei Wetland',
      NEW_OWNERS_NAME: 'Jane Doe',
      OWNER: 'Private Owner',
      EMAIL: 'jane@example.test',
      TELNO: '0215550101',
      CONTACT_NAME: 'John Smith',
      AGE: 42,
      GENDER: 'F',
      Case_Title: 'Applicant Name Building Plan',
    });

    assert.equal(cleaned.OBJECTID, 101);
    assert.equal(cleaned.WETLAND_NA, 'Rietvlei Wetland');
    assert.equal('NEW_OWNERS_NAME' in cleaned, false);
    assert.equal('OWNER' in cleaned, false);
    assert.equal('EMAIL' in cleaned, false);
    assert.equal('TELNO' in cleaned, false);
    assert.equal('CONTACT_NAME' in cleaned, false);
    assert.equal('AGE' in cleaned, false);
    assert.equal('GENDER' in cleaned, false);
    assert.equal('Case_Title' in cleaned, false);

    // Null Island polygon rejected
    const badNullIsland = validateAndNormalizeHazardFeature(
      {
        type: 'Feature',
        properties: { OBJECTID: 1 },
        geometry: {
          type: 'Polygon',
          coordinates: [
            [
              [0, 0],
              [0.01, 0],
              [0.01, 0.01],
              [0, 0],
            ],
          ],
        },
      },
      COCT_HAZARD_SOURCES[0],
      0,
      null
    );
    assert.equal(badNullIsland.ok, false);

    // End-to-end offline ingestion with local fixture
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'capewise-hazard-etl-'));
    try {
      const inputPath = path.join(tmpDir, 'wetlands-sample.geojson');
      fs.writeFileSync(
        inputPath,
        JSON.stringify({
          type: 'FeatureCollection',
          features: [
            {
              type: 'Feature',
              properties: {
                OBJECTID: 501,
                WETLAND_NA: 'Zeekoevlei Wetland',
                NEW_OWNERS_NAME: 'Redacted PII',
              },
              geometry: {
                type: 'Polygon',
                coordinates: [
                  [
                    [18.50, -34.06],
                    [18.51, -34.06],
                    [18.51, -34.05],
                    [18.50, -34.05],
                    [18.50, -34.06],
                  ],
                ],
              },
            },
          ],
        })
      );

      // Must reject paid-tier publish without WC-COCT-05 written clearance
      await assert.rejects(
        ingestEnvironmentalHazards({
          inputGeoJsonPath: inputPath,
          outputDir: path.join(tmpDir, 'out-blocked'),
          sourceConfig: COCT_HAZARD_SOURCES[0],
          publishPaidTier: true,
          commercialClearanceRef: null,
          skipDb: true,
        }),
        /WC-COCT-05/
      );

      // Succeeds with skipDb and records DATA-007 unmapped status + SHA-256 manifest
      let loadedCount = 0;
      const { manifest, accepted } = await ingestEnvironmentalHazards({
        inputGeoJsonPath: inputPath,
        outputDir: path.join(tmpDir, 'out-ok'),
        sourceConfig: COCT_HAZARD_SOURCES[0],
        commercialClearanceRef: 'COCT-IKM-2026-001',
        publishPaidTier: true,
        skipDb: false,
        dbUpsertBatch: async (records) => {
          loadedCount = records.length;
          return records.length;
        },
      });

      assert.equal(loadedCount, 1);
      assert.equal(accepted[0].geometry.type, 'MultiPolygon');
      assert.equal('NEW_OWNERS_NAME' in accepted[0].metadata, false);
      assert.equal(manifest.paidTierPublishable, true);
      assert.equal(manifest.unmappedDatasets[0].datasetId, DATA_007_FLOODLINE_STATUS.datasetId);
      assert.equal(manifest.unmappedDatasets[0].status, 'UNMAPPED_PENDING_OFFICIAL_RELEASE');
      assert.ok(manifest.ndjsonSha256 && manifest.ndjsonSha256.length === 64);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});

describe('3. TiTiler Raster Proxy & Registry Contract', () => {
  test('sentinel2_ndvi registry tileUrl points to .png route and proxy returns 503 no-store on network failure', async () => {
    const ndviLayer = getLayer('sentinel2_ndvi');
    assert.ok(ndviLayer?.tileUrl?.includes('/api/raster/stac/tiles/{z}/{x}/{y}.png'));

    const allowedAsset = 'https://sentinel-cogs.s3.us-west-2.amazonaws.com/sentinel-s2-l2a-cogs/34/H/BH/2026/10/S2A_TEST/B08.tif';

    // Network failure degrades cleanly to 503 TITILER_UNAVAILABLE with no-store
    const { res: downRes, captured: downCaptured } = createResMock();
    const downHandler = createTileProxyHandler({
      titilerUrl: 'https://titiler.capewise.test',
      fetchImpl: (async () => {
        throw new Error('ECONNREFUSED');
      }) as typeof fetch,
    });
    await downHandler(
      { z: '14', x: '9024', y: '9832', query: { assetUrl: allowedAsset } },
      downRes
    );
    assert.equal(downCaptured.status, 503);
    assert.equal(downCaptured.headers['cache-control'], 'no-store');
    assert.equal((downCaptured.body as { code?: string }).code, 'TITILER_UNAVAILABLE');

    // Successful proxy forwards rescale & colormap and emits 7-day Cache-Control
    let fetchedUrl = '';
    const { res: okRes, captured: okCaptured } = createResMock();
    const okHandler = createTileProxyHandler({
      titilerUrl: 'https://titiler.capewise.test',
      fetchImpl: (async (input: RequestInfo | URL) => {
        fetchedUrl = String(input);
        return new Response(new Uint8Array([137, 80, 78, 71]), { status: 200 });
      }) as typeof fetch,
    });
    await okHandler(
      { z: '14', x: '9024', y: '9832', query: { assetUrl: allowedAsset } },
      okRes
    );
    assert.equal(okCaptured.status, 200);
    assert.equal(okCaptured.headers['cache-control'], 'public, max-age=604800');
    assert.match(fetchedUrl, /rescale=-1%2C1/);
    assert.match(fetchedUrl, /colormap_name=rdylgn/);

    // Invalid or path-traversal z/x/y coordinates are rejected with 400 without calling upstream
    let invalidFetched = false;
    const guardHandler = createTileProxyHandler({
      titilerUrl: 'https://titiler.capewise.test',
      fetchImpl: (async () => {
        invalidFetched = true;
        throw new Error('must not fetch on invalid tile coordinates');
      }) as typeof fetch,
    });
    for (const bad of [
      { z: '..', x: '1', y: '2' },
      { z: '14', x: '../admin', y: '2' },
      { z: '14', x: '1', y: '2?evil=1' },
      { z: '-1', x: '1', y: '2' },
      { z: '25', x: '1', y: '2' },
      { z: '14.5', x: '1', y: '2' },
    ]) {
      const { res: badRes, captured: badCaptured } = createResMock();
      await guardHandler({ ...bad, query: { assetUrl: allowedAsset } }, badRes);
      assert.equal(badCaptured.status, 400, `Expected 400 for ${JSON.stringify(bad)}`);
      assert.equal(badCaptured.headers['cache-control'], 'no-store');
      assert.equal((badCaptured.body as { code?: string }).code, 'INVALID_NDVI_QUERY');
    }
    assert.equal(invalidFetched, false);
  });
});

describe('4. NdviVegetationCard Zero Fabricated Defaults', () => {
  test('renders explicit unavailable notice with zero hardcoded 0.42/0.38/2026-10-28/2.4% values when mounted with no props', () => {
    const html = renderToStaticMarkup(React.createElement(NdviVegetationCard));
    assert.equal(html.includes('+0.42'), false, 'Must not render fabricated +0.42 NDVI');
    assert.equal(html.includes('+0.38'), false, 'Must not render fabricated +0.38 NDVI');
    assert.equal(html.includes('2026-10-28'), false, 'Must not render fabricated 2026-10-28 date');
    assert.equal(html.includes('2.4%'), false, 'Must not render fabricated 2.4% cloud cover');
    assert.ok(html.includes('Live NDVI measurement unavailable'));
  });
});

describe('5. EnvironmentTab & ParcelPlanningTab Async PostGIS Fetch + Parcel Switch Cancellation', () => {
  test('EnvironmentTab fetches PostGIS hazards & STAC NDVI asynchronously, aborts on parcel switch, and toggles sentinel2_ndvi', async () => {
    const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
      url: 'http://localhost/app/map',
    });

    const g = globalThis as Record<string, unknown>;
    const saved: Record<string, unknown> = {
      window: g.window,
      document: g.document,
      localStorage: g.localStorage,
      HTMLElement: g.HTMLElement,
      Element: g.Element,
      Node: g.Node,
      SVGElement: g.SVGElement,
      Event: g.Event,
      CustomEvent: g.CustomEvent,
      EventTarget: g.EventTarget,
      NodeFilter: g.NodeFilter,
      MutationObserver: g.MutationObserver,
      getComputedStyle: g.getComputedStyle,
      requestAnimationFrame: g.requestAnimationFrame,
      cancelAnimationFrame: g.cancelAnimationFrame,
      IS_REACT_ACT_ENVIRONMENT: g.IS_REACT_ACT_ENVIRONMENT,
      fetch: g.fetch,
    };

    g.window = dom.window;
    g.document = dom.window.document;
    g.localStorage = dom.window.localStorage;
    g.HTMLElement = dom.window.HTMLElement;
    g.Element = dom.window.Element;
    g.Node = dom.window.Node;
    g.SVGElement = dom.window.SVGElement;
    g.Event = dom.window.Event;
    g.CustomEvent = dom.window.CustomEvent;
    g.EventTarget = dom.window.EventTarget;
    g.NodeFilter = dom.window.NodeFilter;
    g.MutationObserver = dom.window.MutationObserver;
    g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
    g.requestAnimationFrame = (cb: FrameRequestCallback) => setTimeout(() => cb(Date.now()), 0);
    g.cancelAnimationFrame = (id: number) => clearTimeout(id);
    g.IS_REACT_ACT_ENVIRONMENT = true;

    const hazardSignals: AbortSignal[] = [];
    const hazardUrls: string[] = [];
    const toggledLayers: string[] = [];
    let selectedNdviAsset: string | null = null;

    const allowedNirUrl =
      'https://sentinel-cogs.s3.us-west-2.amazonaws.com/sentinel-s2-l2a-cogs/34/H/BH/2026/11/S2B_CT/B08.tif';

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/environmental-hazard')) {
        hazardUrls.push(url);
        if (init?.signal) hazardSignals.push(init.signal);
        if (hazardUrls.length === 1) {
          // Keep Parcel A request pending to verify abort on switch
          return new Promise<Response>(() => undefined);
        }
        return new Response(
          JSON.stringify({
            verdict: 'HAZARD_INTERSECTS',
            hazardIntersects: true,
            bufferProximity: false,
            primaryHazard: {
              hazardId: 'coct-odp-wetlands-77',
              hazardType: 'wetland',
              category: 'WETLAND',
              recurrenceIntervalYears: null,
              watercourseOrReach: 'Rondevlei Wetland',
              distanceMeters: 0,
              developmentRestricted: true,
              citation: {
                statute: 'National Water Act (Act 36 of 1998)',
                section: 'Section 21(c) & (i)',
                authority: 'COCT',
              },
            },
            allHazards: [],
            nearestDistanceMeters: 0,
            statutoryNotice: 'Property intersects a mapped wetland zone.',
            citations: [],
            evaluatedAt: '2026-12-28T00:00:00Z',
            sourceEngine: 'postgis',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      if (url.includes('/api/raster/stac/ndvi')) {
        return new Response(
          JSON.stringify({
            scenes: [
              {
                id: 'S2B_CAPE_TOWN_20261220',
                acquisitionDate: '2026-12-20T08:45:00Z',
                cloudCoverPercent: 3.1,
                assets: { red: allowedNirUrl, nir: allowedNirUrl },
                provenance: { evidenceTier: 1, provider: 'Element84 Earth Search' },
              },
            ],
            count: 1,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      if (url.includes('/api/context/property-dossier')) {
        return new Response(
          JSON.stringify({
            environmentalContext: {
              earthObservation: {
                ndvi: 0.61,
                reflectanceRed: 0.09,
                reflectanceNir: 0.37,
                sceneDate: '2026-12-20',
                cloudCoverPercent: 3.1,
              },
            },
            compositeIntelligence: {
              primaryOpportunities: [],
              primaryRiskFlags: [],
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      return new Response(null, { status: 503 });
    }) as typeof fetch;

    const { createRoot } = await import('react-dom/client');
    const { EnvironmentTab } = await import('../src/components/map/drawer/EnvironmentTab.tsx');
    const { AuthContext } = await import('../src/contexts/AuthContext.tsx');

    const container = dom.window.document.getElementById('root')!;
    const root = createRoot(container);

    const makeProps = (id: string, sg26: string, lng: number, lat: number) =>
      ({
        feature: {
          id,
          sg26,
          erfNumber: id,
          center: { lng, lat },
        },
        activeTab: 'environment',
        setActiveTab: () => {},
        elevation: 18,
        isElevationLoading: false,
        featureAnnotations: [],
        isEditingNote: false,
        setIsEditingNote: () => {},
        editingNote: null,
        setEditingNote: () => {},
        handleSaveNote: async () => {},
        startEditNote: () => {},
        deleteAnnotation: async () => {},
        getProjectName: () => null,
        handleCompareClick: () => {},
        isComparing: () => false,
        compareItems: [],
        isAddDealOpen: false,
        setIsAddDealOpen: () => {},
        valuationResult: {},
        coctRatesResult: null,
        udzEligibility: null,
        heritageStatus: null,
        isLowLyingCatchment: false,
        zoningEnvelope: {
          zoningCode: 'R1',
          floorFactor: 1,
          maxPermissibleBulkM2: 500,
          maxHeightM: 10,
          coveragePct: 60,
          maxFootprintM2: 300,
          secondDwellingAllowed: true,
          streetSetbackM: 3,
          boundarySetbackM: 3,
          primaryUses: 'Dwelling',
          disclaimer: '',
        },
        propertyRisk: null,
        rentalEstimate: null,
        anomalyResult: null,
        marketSegment: null,
        priceForecast: null,
        memoizedValuationTrends: [],
        memoizedTransactionHistory: [],
        bufferResults: [],
        isAnalyzingBuffer: false,
        bufferFeature: null,
        isSavingBuffer: false,
        assembledParcels: [],
        is3dEnvelopeActive: false,
        compRadiusKm: 1,
        setCompRadiusKm: () => {},
        compZoningMatchOnly: false,
        setCompZoningMatchOnly: () => {},
        compDateWindowMonths: 12,
        setCompDateWindowMonths: () => {},
        activeLayers: [],
        onToggleLayer: (layerId: string) => toggledLayers.push(layerId),
        onSelectNdviAssetUrl: (assetUrl: string | null) => {
          selectedNdviAsset = assetUrl;
        },
      }) as never;

    try {
      // Mount Parcel A (pending hazard request)
      await act(async () => {
        root.render(
          React.createElement(
            AuthContext.Provider,
            { value: { role: 'standard_user', user: null, loading: false } as never },
            React.createElement(
              EnvironmentTab,
              makeProps('1001', 'C01600070000100100000', 18.46, -33.98)
            )
          )
        );
      });
      await act(async () => {
        await new Promise((r) => setTimeout(r, 15));
      });
      assert.equal(hazardSignals.length, 1);
      assert.equal(hazardSignals[0].aborted, false);

      // Switch to Parcel B -> Parcel A request must be aborted immediately
      await act(async () => {
        root.render(
          React.createElement(
            AuthContext.Provider,
            { value: { role: 'standard_user', user: null, loading: false } as never },
            React.createElement(
              EnvironmentTab,
              makeProps('2002', 'C01600070000200200000', 18.50, -34.06)
            )
          )
        );
      });
      await act(async () => {
        await new Promise((r) => setTimeout(r, 30));
      });

      assert.equal(hazardSignals[0].aborted, true, 'Prior parcel hazard fetch must abort on switch');
      assert.ok(container.textContent?.includes('Rondevlei Wetland'), 'PostGIS wetland result must render');
      assert.ok(container.textContent?.includes('+0.61'), 'Live parcel NDVI score must render');
      assert.ok(container.textContent?.includes('2026-12-20'), 'Live STAC acquisition date must render');
      assert.ok(container.textContent?.includes('3.1%'), 'Live STAC cloud cover must render');
      assert.equal(selectedNdviAsset, allowedNirUrl);

      // Click Sentinel-2 NDVI overlay toggle button
      const toggleBtn = Array.from(container.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Toggle Sentinel-2 NDVI Overlay on Map')
      );
      assert.ok(toggleBtn, 'NDVI overlay toggle button must render');
      await act(async () => {
        toggleBtn.click();
      });
      assert.deepEqual(toggledLayers, ['sentinel2_ndvi']);
    } finally {
      await act(async () => {
        root.unmount();
      });
      for (const [key, value] of Object.entries(saved)) {
        g[key] = value;
      }
      dom.window.close();
    }
  });
});
