/**
 * ============================================================
 * FILE: src/server/routes/environmentalHazardsLayerRoute.test.ts
 * PURPOSE:
 *   Unit, HTTP integration, and compliance tests for the
 *   GET /api/layers/environmental-hazards viewport proxy, statutory seed
 *   merge, circuit breaker degradation, mapLayerRegistry wiring,
 *   ClimateResilienceService client consumption, and MapPage geometry
 *   filtering.
 *
 * RESPONSIBILITIES:
 *   - Verify viewport bbox validation and bulk-harvesting span protection
 *   - Verify happy-path merge of 7 statutory COCT_ENVIRONMENTAL_HAZARDS
 *     polygons with live CoCT Wetlands polygons and Coastal Urban Edge polylines
 *   - Verify simulated timeouts on citymaps.capetown.gov.za return HTTP 200
 *     with all 7 statutory features and degraded-status headers
 *   - Verify per-upstream circuit breaker opens after consecutive failures and
 *     recovers after cooldown
 *   - Verify COCT_COMMERCIAL_CLEARANCE_APPROVED=false compliance: no Firestore
 *     or disk persistence and Cache-Control: private, no-store
 *   - Verify dead Flood_Lines_and_Risk_Areas URL is removed from mapLayerRegistry
 *   - Verify ClimateResilienceService.getFloodlinesGeoJSON() and MapPage filters
 *
 * ARCHITECTURE ROLE:
 *   Automated test suite executed via `npx tsx --test` and `npm run test:discover`.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import geojsonvt from 'geojson-vt';
import vtpbf from 'vt-pbf';
import { COCT_ENVIRONMENTAL_HAZARDS } from '../../data/coctEnvironmentalHazards.ts';
import { COCT_COMMERCIAL_CLEARANCE_APPROVED } from '../../config/complianceFlags.ts';
import { getLayer } from '../../registry/mapLayerRegistry.ts';
import { ClimateResilienceService } from '../../services/planning/ClimateResilienceService.ts';
import {
  COCT_COASTAL_URBAN_EDGE_QUERY_URL,
  COCT_WETLANDS_QUERY_URL,
  UpstreamCircuitBreaker,
  createEnvironmentalHazardsLayerHandler,
  parseViewportBbox,
  type EnvironmentalHazardsLayerDeps,
  type MergedEnvironmentalHazardsFeatureCollection,
} from './environmentalHazardsLayerRoute.ts';

const CAPE_TOWN_BBOX = '18.35,-34.12,18.55,-33.85';

const SAMPLE_WETLANDS_GEOJSON = {
  type: 'FeatureCollection',
  features: [
    {
      type: 'Feature',
      id: 401,
      properties: {
        OBJECTID: 401,
        WETLAND_NAME: 'Rietvlei Seasonal Pan',
        HGM_TYPE: 'Depression',
      },
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [18.49, -33.84],
            [18.50, -33.84],
            [18.50, -33.83],
            [18.49, -33.83],
            [18.49, -33.84],
          ],
        ],
      },
    },
  ],
};

const SAMPLE_COASTAL_EDGE_GEOJSON = {
  type: 'FeatureCollection',
  features: [
    {
      type: 'Feature',
      id: 901,
      properties: {
        OBJECTID: 901,
        NAME: 'Table Bay Coastal Urban Edge',
      },
      geometry: {
        type: 'LineString',
        coordinates: [
          [18.475, -33.89],
          [18.485, -33.885],
          [18.495, -33.88],
        ],
      },
    },
  ],
};

async function withServer(
  deps: EnvironmentalHazardsLayerDeps,
  fn: (baseUrl: string) => Promise<void>
): Promise<void> {
  const app = express();
  app.get('/api/layers/environmental-hazards', createEnvironmentalHazardsLayerHandler(deps));
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  try {
    await fn(baseUrl);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

describe('GET /api/layers/environmental-hazards — viewport proxy & statutory merge', () => {
  it('validates viewport bbox bounds and guards against oversized bulk bboxes', () => {
    const valid = parseViewportBbox(CAPE_TOWN_BBOX);
    assert.equal(valid.ok, true);
    assert.deepEqual(valid.bbox, [18.35, -34.12, 18.55, -33.85]);

    const missing = parseViewportBbox(undefined);
    assert.equal(missing.ok, true);
    assert.equal(missing.bbox, null);

    const invalid = parseViewportBbox('not,a,valid,bbox');
    assert.equal(invalid.ok, false);

    const inverted = parseViewportBbox('18.6,-33.8,18.4,-34.1');
    assert.equal(inverted.ok, false);

    const bulk = parseViewportBbox('10.0,-40.0,30.0,-20.0');
    assert.equal(bulk.ok, true);
    assert.equal(bulk.bbox, null);
    assert.equal(bulk.tooWide, true);
  });

  it('merges 7 statutory polygons with live CoCT Wetlands polygons and Coastal Urban Edge polylines', async () => {
    const requestedUrls: string[] = [];
    const fetchImpl: typeof fetch = async (input) => {
      const url = String(input);
      requestedUrls.push(url);
      if (url.startsWith(COCT_WETLANDS_QUERY_URL)) {
        return new globalThis.Response(JSON.stringify(SAMPLE_WETLANDS_GEOJSON), {
          status: 200,
          headers: { 'content-type': 'application/geo+json' },
        });
      }
      if (url.startsWith(COCT_COASTAL_URBAN_EDGE_QUERY_URL)) {
        return new globalThis.Response(JSON.stringify(SAMPLE_COASTAL_EDGE_GEOJSON), {
          status: 200,
          headers: { 'content-type': 'application/geo+json' },
        });
      }
      throw new Error(`Unexpected upstream URL: ${url}`);
    };

    await withServer({ fetchImpl, timeoutMs: 1000 }, async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/layers/environmental-hazards?bbox=${CAPE_TOWN_BBOX}`);
      assert.equal(res.status, 200);
      assert.equal(res.headers.get('x-capewise-layer-status'), 'live');
      assert.equal(res.headers.get('x-capewise-degraded'), 'false');
      assert.equal(res.headers.get('cache-control'), 'private, no-store');

      const body = (await res.json()) as MergedEnvironmentalHazardsFeatureCollection;
      assert.equal(body.type, 'FeatureCollection');
      assert.equal(body.metadata.statutoryFeatureCount, 7);
      assert.equal(body.metadata.liveFeatureCount, 2);
      assert.equal(body.features.length, 9);

      // Verify both upstreams were queried strictly with viewport geometry
      assert.equal(requestedUrls.length, 2);
      assert.ok(requestedUrls.every((u) => u.includes(`geometry=${encodeURIComponent(CAPE_TOWN_BBOX)}`)));

      // Verify every feature carries sourceAuthority and hazardType
      for (const f of body.features) {
        const props = f.properties as Record<string, unknown>;
        assert.ok(typeof props.sourceAuthority === 'string' && props.sourceAuthority.length > 0);
        assert.ok(typeof props.hazardType === 'string' && props.hazardType.length > 0);
      }

      const wetland = body.features.find((f) => f.properties?.hazardType === 'wetland_indicative');
      assert.ok(wetland, 'Merged GeoJSON must include normalized wetland feature');
      assert.equal(wetland.geometry.type, 'Polygon');
      assert.equal(wetland.properties?.isStatutory, false);
      assert.match(String(wetland.properties?.sourceAuthority), /Open Data Portal/i);

      const coastalEdge = body.features.find((f) => f.properties?.hazardType === 'coastal_urban_edge');
      assert.ok(coastalEdge, 'Merged GeoJSON must include normalized coastal urban edge polyline');
      assert.equal(coastalEdge.geometry.type, 'LineString');
      assert.equal(coastalEdge.properties?.isStatutory, false);
    });
  });

  it('degrades cleanly to HTTP 200 with 7 statutory features and degraded headers on citymaps timeout', async () => {
    const fetchImpl: typeof fetch = async (input) => {
      const url = String(input);
      if (url.startsWith(COCT_COASTAL_URBAN_EDGE_QUERY_URL)) {
        const err = new Error('The operation timed out');
        err.name = 'TimeoutError';
        throw err;
      }
      const err = new Error('Upstream wetlands timeout');
      err.name = 'TimeoutError';
      throw err;
    };

    await withServer({ fetchImpl, timeoutMs: 250 }, async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/layers/environmental-hazards?bbox=${CAPE_TOWN_BBOX}`);
      assert.equal(res.status, 200);
      assert.equal(res.headers.get('x-capewise-layer-status'), 'degraded');
      assert.equal(res.headers.get('x-capewise-degraded'), 'true');
      assert.match(String(res.headers.get('x-capewise-degraded-reason')), /coastal_urban_edge:timeout/);

      const body = (await res.json()) as MergedEnvironmentalHazardsFeatureCollection;
      assert.equal(body.features.length, 7);
      assert.equal(body.metadata.status, 'degraded');
      assert.equal(body.metadata.degraded, true);
      assert.ok(body.metadata.notice && body.metadata.notice.length > 0);
      assert.equal(body.metadata.upstreams.coastalUrbanEdge.status, 'timeout');
    });
  });

  it('trips per-upstream circuit breaker after consecutive timeouts and recovers after cooldown', async () => {
    let nowMs = 1_000_000;
    let coastalCalls = 0;
    const circuitBreaker = new UpstreamCircuitBreaker({
      failureThreshold: 2,
      cooldownMs: 30_000,
      now: () => nowMs,
    });

    const fetchImpl: typeof fetch = async (input) => {
      const url = String(input);
      if (url.startsWith(COCT_WETLANDS_QUERY_URL)) {
        return new globalThis.Response(JSON.stringify(SAMPLE_WETLANDS_GEOJSON), {
          status: 200,
          headers: { 'content-type': 'application/geo+json' },
        });
      }
      coastalCalls += 1;
      if (coastalCalls <= 2) {
        const err = new Error('Timed out');
        err.name = 'TimeoutError';
        throw err;
      }
      return new globalThis.Response(JSON.stringify(SAMPLE_COASTAL_EDGE_GEOJSON), {
        status: 200,
        headers: { 'content-type': 'application/geo+json' },
      });
    };

    await withServer({ fetchImpl, timeoutMs: 250, circuitBreaker }, async (baseUrl) => {
      // Failure 1 & 2 open the coastal_urban_edge circuit
      await fetch(`${baseUrl}/api/layers/environmental-hazards?bbox=${CAPE_TOWN_BBOX}`);
      await fetch(`${baseUrl}/api/layers/environmental-hazards?bbox=${CAPE_TOWN_BBOX}`);
      assert.equal(coastalCalls, 2);

      // Call 3 must short-circuit without calling fetchImpl for coastal_urban_edge
      const res3 = await fetch(`${baseUrl}/api/layers/environmental-hazards?bbox=${CAPE_TOWN_BBOX}`);
      const body3 = (await res3.json()) as MergedEnvironmentalHazardsFeatureCollection;
      assert.equal(res3.status, 200);
      assert.equal(coastalCalls, 2, 'Open circuit breaker must short-circuit upstream fetch');
      assert.equal(body3.metadata.upstreams.coastalUrbanEdge.status, 'circuit_open');
      assert.equal(body3.metadata.status, 'partial');
      assert.equal(res3.headers.get('x-capewise-degraded'), 'true');

      // Advance clock past cooldown -> half-open probe succeeds and closes circuit
      nowMs += 31_000;
      const res4 = await fetch(`${baseUrl}/api/layers/environmental-hazards?bbox=${CAPE_TOWN_BBOX}`);
      const body4 = (await res4.json()) as MergedEnvironmentalHazardsFeatureCollection;
      assert.equal(coastalCalls, 3);
      assert.equal(body4.metadata.status, 'live');
      assert.equal(body4.metadata.upstreams.coastalUrbanEdge.status, 'ok');
    });
  });

  it('enforces COCT_COMMERCIAL_CLEARANCE_APPROVED=false with zero Firestore or disk persistence', () => {
    assert.strictEqual(COCT_COMMERCIAL_CLEARANCE_APPROVED, false);

    const routeSource = fs.readFileSync(
      path.resolve(process.cwd(), 'src/server/routes/environmentalHazardsLayerRoute.ts'),
      'utf8'
    );
    assert.doesNotMatch(routeSource, /firebase-admin|getFirestore|writeFile|appendFile|createWriteStream|\.collection\(/);
  });

  it('removes dead Flood_Lines_and_Risk_Areas URL from mapLayerRegistry and points to /api/layers/environmental-hazards', () => {
    const registrySource = fs.readFileSync(
      path.resolve(process.cwd(), 'src/registry/mapLayerRegistry.ts'),
      'utf8'
    );
    assert.doesNotMatch(registrySource, /Flood_Lines_and_Risk_Areas/);

    const layer = getLayer('environmental_hazards');
    assert.ok(layer, 'environmental_hazards must be registered');
    assert.equal(layer.url, '/api/layers/environmental-hazards');
    assert.ok(layer.legend && typeof layer.legend === 'object', 'Legend must be a structured RegistryLegend');
    assert.ok(
      layer.legend.items.some((i) => /Wetlands/i.test(i.label) && /Indicative/i.test(i.label)),
      'Legend must clearly distinguish indicative CoCT ODP wetlands'
    );
    assert.ok(
      layer.legend.items.some((i) => /Coastal Urban Edge/i.test(i.label) && /Indicative/i.test(i.label)),
      'Legend must clearly distinguish indicative CoCT ODP coastal urban edge'
    );
  });

  it('updates ClimateResilienceService.getFloodlinesGeoJSON() to consume merged endpoint and fall back to 7 statutory polygons', async () => {
    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      assert.ok(url.includes('/api/layers/environmental-hazards?bbox=18.35,-34.12,18.55,-33.85'));
      return new globalThis.Response(
        JSON.stringify({
          type: 'FeatureCollection',
          features: [...COCT_ENVIRONMENTAL_HAZARDS.features, ...SAMPLE_COASTAL_EDGE_GEOJSON.features],
          metadata: { status: 'live', degraded: false, notice: null },
        }),
        { status: 200, headers: { 'content-type': 'application/geo+json' } }
      );
    };

    const merged = await ClimateResilienceService.getFloodlinesGeoJSON(
      [18.35, -34.12, 18.55, -33.85],
      mockFetch
    );
    assert.equal(merged.features.length, 8);
    assert.equal(merged.metadata?.degraded, false);

    // Offline / network failure fallback must return all 7 promulgated statutory polygons
    const failingFetch: typeof fetch = async () => {
      throw new Error('Network unreachable');
    };
    const fallback = await ClimateResilienceService.getFloodlinesGeoJSON(
      [18.35, -34.12, 18.55, -33.85],
      failingFetch
    );
    assert.equal(fallback.features.length, 7);
    assert.equal(fallback.metadata?.degraded, true);
  });

  it('backs /api/tiles/environmental_hazards with COCT_ENVIRONMENTAL_HAZARDS and filters MapPage geometries cleanly', () => {
    const tileIndex = new geojsonvt(COCT_ENVIRONMENTAL_HAZARDS as unknown as GeoJSON.FeatureCollection, {
      maxZoom: 20,
      indexMaxZoom: 7,
    });
    // Compute Web Mercator tile coordinates for Diep River Corridor (18.49, -33.925) at z=12
    const z = 12;
    const n = 2 ** z;
    const lng = 18.49;
    const latRad = (-33.925 * Math.PI) / 180;
    const x = Math.floor(((lng + 180) / 360) * n);
    const y = Math.floor(((1 - Math.asinh(Math.tan(latRad)) / Math.PI) / 2) * n);
    const tile = tileIndex.getTile(z, x, y);
    assert.ok(tile, 'COCT_ENVIRONMENTAL_HAZARDS must produce a non-empty vector tile over Cape Town');
    const pbf = Buffer.from(vtpbf.fromGeojsonVt({ environmental_hazards: tile }));
    assert.ok(pbf.byteLength > 0, 'Generated PBF vector tile must be non-empty');

    const serverSource = fs.readFileSync(path.resolve(process.cwd(), 'server.ts'), 'utf8');
    assert.match(serverSource, /layerId === 'environmental_hazards'/);
    assert.match(serverSource, /app\.get\('\/api\/layers\/environmental-hazards',\s*mapsLimiter/);

    const mapPageSource = fs.readFileSync(
      path.resolve(process.cwd(), 'src/pages/app/MapPage.tsx'),
      'utf8'
    );
    assert.match(mapPageSource, /id="planning-floodlines-fill"[\s\S]*?\['Polygon', 'MultiPolygon'\]/);
    assert.match(mapPageSource, /id="planning-coastal-edge-line"[\s\S]*?\['LineString', 'MultiLineString'\]/);
  });
});
