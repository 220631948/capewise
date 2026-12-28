/**
 * ============================================================
 * FILE: src/lib/osint/__tests__/osintReliabilityAndTaxonomy.unit.test.ts
 * PURPOSE:
 *   Unit tests verifying the shared OSINT reliability envelope, timeout-bounded
 *   fetch wrapper, upstream health probe utility, shared POI taxonomy mapper,
 *   OpenGeoJsonProvider Null-Island rejection, StacSentinelProvider outage &
 *   unmeasured-NDVI semantics, stacSentinelNdviTool injected fetch/collections,
 *   OsmTransportProvider transit-only filtering & live mirror health probes,
 *   and PropertySpatialContextService fail-soft score & provenance invariants.
 *
 * RESPONSIBILITIES:
 *   - Verify zero synthetic NDVI values (0.3333 or vegetation_percentage) on STAC outages or unmeasured scenes
 *   - Verify DataGovernor request coalescing is preserved in StacSentinelProvider
 *   - Verify non-transit OSM POIs never inflate busStopsCount500m or transitScore
 *   - Verify OpenGeoJsonProvider rejects [0,0] features and reports valid: false when none remain
 *   - Verify PropertySpatialContextService propagates unavailable envelopes without score inflation
 *
 * ARCHITECTURE ROLE:
 *   Deterministic unit test suite executed via node:test + tsx.
 *
 * KEY ELEMENTS:
 *   - Reliability envelope, timeout, and health probe tests
 *   - POI taxonomy classification tests (OSM + Google Places)
 *   - Provider, tool, and dossier service integration tests with injected fetch mocks
 *
 * DEPENDENCIES:
 *   - node:assert/strict, node:test
 *   - @/lib/osint/reliabilityEnvelope, @/lib/osint/poiTaxonomy
 *   - @/services/geospatialProviders/{StacSentinelProvider,OsmTransportProvider,OpenGeoJsonProvider}
 *   - @/agent-core/tools/stacSentinelNdvi
 *   - @/services/PropertySpatialContextService
 *
 * DATA FLOW:
 *   Input:  Mocked HTTP responses / AbortSignals / OSM & GeoJSON payloads
 *   Output: Verified envelope statuses, measurement states, and domain invariants
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created as part of the OSINT reliability and provenance envelope rollout.
 * ============================================================
 */

import assert from "node:assert/strict";
import test from "node:test";
import {
  fetchWithOsintTimeout,
  OsintUpstreamError,
  probeUpstreamHealth,
} from "@/lib/osint/reliabilityEnvelope";
import {
  classifyGooglePlaceCategory,
  classifyOsmElement,
  isTransitOsmElement,
} from "@/lib/osint/poiTaxonomy";
import { StacSentinelProvider } from "@/services/geospatialProviders/StacSentinelProvider";
import { OsmTransportProvider } from "@/services/geospatialProviders/OsmTransportProvider";
import { OpenGeoJsonProvider } from "@/services/geospatialProviders/OpenGeoJsonProvider";
import { createStacSentinelNdviTool } from "@/agent-core/tools/stacSentinelNdvi";
import { PropertySpatialContextService } from "@/services/PropertySpatialContextService";
import { GeospatialProviderRegistry } from "@/services/geospatialProviders/GeospatialProviderRegistry";
import type { AgentToolContext } from "@/agent-core/types";

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

test("fetchWithOsintTimeout enforces timeout and throws OSINT_TIMEOUT", async () => {
  const slowFetch: typeof fetch = (_input, init) =>
    new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => {
        reject(new DOMException("Aborted", "AbortError"));
      });
    });

  await assert.rejects(
    () =>
      fetchWithOsintTimeout(
        "https://example.test/stac",
        {},
        {
          timeoutMs: 25,
          fetchImpl: slowFetch,
          providerId: "test-stac",
        }
      ),
    (err: unknown) => {
      assert.ok(err instanceof OsintUpstreamError);
      assert.equal(err.code, "OSINT_TIMEOUT");
      assert.equal(err.providerId, "test-stac");
      assert.equal(err.retryable, true);
      return true;
    }
  );
});

test("fetchWithOsintTimeout throws OSINT_UPSTREAM_HTTP_ERROR on 503 when throwOnHttpError is enabled", async () => {
  const failingFetch: typeof fetch = async () => jsonResponse({ error: "down" }, 503);

  await assert.rejects(
    () =>
      fetchWithOsintTimeout(
        "https://example.test/places",
        {},
        {
          fetchImpl: failingFetch,
          providerId: "google-places",
          throwOnHttpError: true,
        }
      ),
    (err: unknown) => {
      assert.ok(err instanceof OsintUpstreamError);
      assert.equal(err.code, "OSINT_UPSTREAM_HTTP_ERROR");
      assert.equal(err.statusCode, 503);
      assert.equal(err.retryable, true);
      return true;
    }
  );
});

test("probeUpstreamHealth distinguishes ready, degraded fallback, and offline without fabricating latency", async () => {
  const endpoints = ["https://primary.test/status", "https://fallback.test/status"];
  const readyProbe = await probeUpstreamHealth(endpoints, {
    providerId: "overpass",
    providerName: "Overpass",
    fetchImpl: async () => new Response("ok", { status: 200 }),
  });
  assert.equal(readyProbe.status, "ready");
  assert.equal(typeof readyProbe.latencyMs, "number");

  const degradedProbe = await probeUpstreamHealth(endpoints, {
    providerId: "overpass",
    providerName: "Overpass",
    fetchImpl: async (input) => {
      if (String(input).includes("primary")) {
        return new Response("unavailable", { status: 503 });
      }
      return new Response("ok", { status: 200 });
    },
  });
  assert.equal(degradedProbe.status, "degraded");
  assert.equal(typeof degradedProbe.latencyMs, "number");

  const offlineProbe = await probeUpstreamHealth(endpoints, {
    providerId: "overpass",
    providerName: "Overpass",
    fetchImpl: async () => {
      throw new Error("ECONNREFUSED");
    },
  });
  assert.equal(offlineProbe.status, "offline");
  assert.equal(offlineProbe.latencyMs, undefined);
});

test("POI taxonomy excludes non-transit OSM tags and classifies Google Places Other accurately", () => {
  assert.equal(classifyOsmElement({ highway: "bus_stop" }).transitKind, "bus_stop");
  assert.equal(classifyOsmElement({ railway: "station" }).transitKind, "train_station");
  assert.equal(classifyOsmElement({ amenity: "taxi" }).transitKind, "taxi_rank");

  const nonTransitSamples: Array<Record<string, string>> = [
    { amenity: "school" },
    { amenity: "hospital" },
    { amenity: "clinic" },
    { shop: "supermarket" },
    { leisure: "park" },
    { amenity: "police" },
    { amenity: "restaurant" },
  ];
  for (const tags of nonTransitSamples) {
    assert.equal(isTransitOsmElement(tags), false);
    assert.equal(classifyOsmElement(tags).transitKind, null);
  }

  assert.equal(classifyGooglePlaceCategory("bus_station"), "transit");
  assert.equal(classifyGooglePlaceCategory("primary_school"), "school");
  assert.equal(classifyGooglePlaceCategory("hospital"), "health");
  assert.equal(classifyGooglePlaceCategory("supermarket"), "retail");
  assert.equal(classifyGooglePlaceCategory("coffee_shop"), "food");
  assert.equal(classifyGooglePlaceCategory("national_park"), "other");
  assert.equal(classifyGooglePlaceCategory("bank"), "other");
  assert.equal(classifyGooglePlaceCategory(undefined, ["point_of_interest"]), "other");
});

test("OpenGeoJsonProvider rejects Null-Island [0,0] features and returns valid: false when none remain", () => {
  const provider = new OpenGeoJsonProvider();

  const allNullIsland = provider.validateAndNormalizeGeoJson({
    type: "FeatureCollection",
    features: [
      {
        type: "Feature",
        geometry: { type: "Point", coordinates: [0, 0] },
        properties: { name: "Bad Point" },
      },
      {
        type: "Feature",
        geometry: {
          type: "Polygon",
          coordinates: [
            [
              [0, 0],
              [0.0001, 0],
              [0.0001, 0.0001],
              [0, 0],
            ],
          ],
        },
        properties: { name: "Bad Polygon" },
      },
    ],
  });

  assert.equal(allNullIsland.valid, false);
  assert.equal(allNullIsland.rejectedNullIslandCount, 2);
  assert.ok(allNullIsland.error?.includes("Null-Island"));

  const mixed = provider.validateAndNormalizeGeoJson({
    type: "FeatureCollection",
    features: [
      {
        type: "Feature",
        geometry: { type: "Point", coordinates: [0, 0] },
        properties: { name: "Bad Point" },
      },
      {
        type: "Feature",
        geometry: { type: "Point", coordinates: [18.4241, -33.9249] },
        properties: { name: "Cape Town CBD" },
      },
    ],
  });

  assert.equal(mixed.valid, true);
  assert.equal(mixed.featureCount, 1);
  assert.equal(mixed.rejectedNullIslandCount, 1);
  assert.equal(mixed.normalizedCollection?.features.length, 1);
});

test("StacSentinelProvider reports UNAVAILABLE on STAC outages with zero synthetic 0.3333 NDVI", async () => {
  const failingFetch: typeof fetch = async () => jsonResponse({ error: "STAC outage" }, 503);
  const provider = new StacSentinelProvider({ fetchImpl: failingFetch });

  const result = await provider.getParcelObservation(18.4241, -33.9249, {
    forceFresh: true,
    timeoutMs: 500,
  });

  assert.equal(result.state, "UNAVAILABLE");
  assert.equal(result.data, null);
  assert.equal(result.reliability?.status, "unavailable");
  assert.equal(result.reliability?.measurementState, "unavailable");
  assert.ok(result.error);
});

test("StacSentinelProvider returns unmeasured NDVI without reflectance sampler, exact NDVI with sampler, and preserves coalescing", async () => {
  let fetchCalls = 0;
  const stacSceneFetch: typeof fetch = async () => {
    fetchCalls += 1;
    await new Promise((resolve) => setTimeout(resolve, 15));
    return jsonResponse({
      type: "FeatureCollection",
      features: [
        {
          id: "S2A_34HBH_20261220_0_L2A",
          collection: "sentinel-2-l2a",
          properties: {
            datetime: "2026-12-20T08:40:00Z",
            "eo:cloud_cover": 8.4,
            "s2:vegetation_percentage": 72,
          },
          assets: {
            red: { href: "https://example.test/B04.tif" },
            nir: { href: "https://example.test/B08.tif" },
          },
        },
      ],
    });
  };

  const provider = new StacSentinelProvider({ fetchImpl: stacSceneFetch });

  // Concurrent identical requests must coalesce into 1 upstream fetch via DataGovernor
  const [r1, r2] = await Promise.all([
    provider.getParcelObservation(18.4255, -33.9255, { timeoutMs: 1000 }),
    provider.getParcelObservation(18.4255, -33.9255, { timeoutMs: 1000 }),
  ]);

  assert.equal(fetchCalls, 1);
  assert.equal(r1.reliability?.status, "ok");
  assert.equal(r1.reliability?.measurementState, "unmeasured");
  assert.equal(r1.data?.ndvi, null);
  assert.equal(r1.data?.ndviMeasured, false);
  assert.equal(r2.data?.ndvi, null);

  // With an explicit reflectance sampler, NDVI is mathematically computed and marked measured
  const measured = await provider.getParcelObservation(18.431, -33.931, {
    forceFresh: true,
    timeoutMs: 1000,
    customReflectanceSampler: async () => ({ red: 0.1, nir: 0.5 }),
  });

  assert.equal(measured.reliability?.status, "ok");
  assert.equal(measured.reliability?.measurementState, "measured");
  assert.equal(measured.data?.ndviMeasured, true);
  assert.equal(measured.data?.ndvi, Number(((0.5 - 0.1) / (0.5 + 0.1)).toFixed(4)));

  // Live health probe uses injected fetch (no hardcoded 150ms)
  const offlineHealthProvider = new StacSentinelProvider({
    fetchImpl: async () => {
      throw new Error("ECONNREFUSED");
    },
  });
  const health = await offlineHealthProvider.checkHealth();
  assert.equal(health.status, "offline");
  assert.equal(health.latencyMs, undefined);
});

test("createStacSentinelNdviTool uses injected deps.fetch, supports configured collections, and propagates outages", async () => {
  const requestedBodies: Array<Record<string, unknown>> = [];
  const mockFetch: typeof fetch = async (_input, init) => {
    if (typeof init?.body === "string") {
      requestedBodies.push(JSON.parse(init.body) as Record<string, unknown>);
    }
    return jsonResponse({
      features: [
        {
          id: "LC09_L2SP_175084_20261215",
          collection: "landsat-c2-l2",
          properties: {
            datetime: "2026-12-15T08:15:00Z",
            "eo:cloud_cover": 6.2,
          },
          assets: {
            red: { href: "https://example.test/red.tif" },
            nir08: { href: "https://example.test/nir.tif" },
          },
        },
      ],
    });
  };

  const tool = createStacSentinelNdviTool(
    { fetch: mockFetch },
    { defaultCollections: ["sentinel-2-l2a", "landsat-c2-l2"], timeoutMs: 1000 }
  );

  const ctx: AgentToolContext = {
    userId: "user-test-1",
    tenantId: "tenant-test-1",
    sessionId: "sess-test-1",
    traceId: "trace-stac-1",
    budgetRemainingCent: 1000,
    signal: new AbortController().signal,
  };

  const result = await tool.handler(
    {
      bbox: [18.42, -33.93, 18.43, -33.92],
      collections: ["sentinel-2-l2a", "landsat-c2-l2"],
    },
    ctx
  );

  assert.equal(requestedBodies.length, 1);
  assert.deepEqual(requestedBodies[0].collections, ["sentinel-2-l2a", "landsat-c2-l2"]);
  const jsonBlock = result.content.find((block) => block.type === "json");
  assert.ok(jsonBlock && jsonBlock.type === "json");
  const parsed = jsonBlock.data as {
    collection: string;
    indexComputed: boolean;
    reliability: { status: string; measurementState: string };
  };
  assert.equal(parsed.collection, "landsat-c2-l2");
  assert.equal(parsed.indexComputed, false);
  assert.equal(parsed.reliability.status, "ok");
  assert.equal(parsed.reliability.measurementState, "unmeasured");

  // Outages must propagate as OsintUpstreamError (not swallowed as empty)
  const failingTool = createStacSentinelNdviTool(
    { fetch: async () => jsonResponse({ error: "unavailable" }, 503) },
    { timeoutMs: 300 }
  );

  await assert.rejects(
    async () => failingTool.handler({ bbox: [18.42, -33.93, 18.43, -33.92] }, ctx),
    (err: unknown) => {
      assert.ok(err instanceof OsintUpstreamError);
      return true;
    }
  );
});

test("OsmTransportProvider excludes non-transit OSM elements from transit scoring and probes mirror health", async () => {
  const mockOverpassFetch: typeof fetch = async (input) => {
    const url = String(input);
    if (url.includes("/api/status")) {
      return new Response("Connected as: 123\n2 slots available now.", { status: 200 });
    }
    return jsonResponse({
      elements: [
        {
          type: "node",
          id: 101,
          lat: -33.9249,
          lon: 18.4241,
          tags: { highway: "bus_stop", name: "Civic Centre MyCiTi" },
        },
        {
          type: "node",
          id: 102,
          lat: -33.925,
          lon: 18.4242,
          tags: { amenity: "school", name: "Example High School" },
        },
        {
          type: "node",
          id: 103,
          lat: -33.9251,
          lon: 18.4243,
          tags: { amenity: "hospital", name: "Example Hospital" },
        },
        {
          type: "node",
          id: 104,
          lat: -33.9252,
          lon: 18.4244,
          tags: { shop: "supermarket", name: "Example Grocer" },
        },
        {
          type: "node",
          id: 105,
          lat: -33.9253,
          lon: 18.4245,
          tags: { leisure: "park", name: "Example Park" },
        },
      ],
    });
  };

  const provider = new OsmTransportProvider({ fetchImpl: mockOverpassFetch });
  const health = await provider.checkHealth();
  assert.equal(health.status, "ready");
  assert.equal(typeof health.latencyMs, "number");

  const transit = await provider.getPropertyTransitSummary(18.4241, -33.9249, 800, {
    forceFresh: true,
    timeoutMs: 1000,
  });

  assert.equal(transit.reliability?.status, "ok");
  assert.equal(transit.data?.busStopsCount500m, 1);
  assert.equal(transit.data?.amenities.length, 1);
  assert.equal(transit.data?.amenities[0].name, "Civic Centre MyCiTi");
  assert.equal(transit.data?.transitScore, 65);
});

test("PropertySpatialContextService propagates unavailable envelopes without inflating opportunities, risk flags, or composite score", async () => {
  const unavailableResponse = {
    data: null,
    state: "UNAVAILABLE" as const,
    fromCache: false,
    retrievedAt: new Date().toISOString(),
    source: "mock-unavailable",
    error: "Upstream service unavailable",
    reliability: {
      status: "unavailable" as const,
      measurementState: "unavailable" as const,
      data: null,
      provenance: {
        providerId: "mock",
        source: "mock-unavailable",
        attribution: "Test Attribution",
        retrievedAt: new Date().toISOString(),
        lifecycleState: "UNAVAILABLE" as const,
      },
      error: {
        code: "OSINT_UPSTREAM_HTTP_ERROR",
        message: "Upstream service unavailable",
        statusCode: 503,
        retryable: true,
      },
    },
  };

  const mockRegistry = {
    getWeatherProvider: () => ({ getObservation: async () => unavailableResponse }),
    getFireProvider: () => ({ getPropertyFireRisk: async () => unavailableResponse }),
    getSeismicProvider: () => ({ getPropertySeismicRisk: async () => unavailableResponse }),
    getTransportProvider: () => ({ getPropertyTransitSummary: async () => unavailableResponse }),
    getStacSentinelProvider: () => ({ getParcelObservation: async () => unavailableResponse }),
  } as unknown as GeospatialProviderRegistry;

  const service = new PropertySpatialContextService(mockRegistry);
  const dossier = await service.assemblePropertyDossier({
    erfNumber: "12345",
    coordinates: [18.4241, -33.9249],
    suburb: "Gardens",
    zoningCode: "SR1",
    marketValuationZar: 3_500_000,
  });

  assert.equal(dossier.providerReliability.weather.status, "unavailable");
  assert.equal(dossier.providerReliability.fireRisk.status, "unavailable");
  assert.equal(dossier.providerReliability.seismicRisk.status, "unavailable");
  assert.equal(dossier.providerReliability.transportAccessibility.status, "unavailable");
  assert.equal(dossier.providerReliability.earthObservation.status, "unavailable");

  // Unavailable providers must not inflate OSINT opportunities or fabricate risk flags
  const osintOpportunities = dossier.compositeIntelligence.primaryOpportunities.filter(
    (item) => !item.includes("Statutory residential municipal rebate")
  );
  assert.equal(osintOpportunities.length, 0);
  assert.equal(dossier.compositeIntelligence.primaryRiskFlags.length, 0);
  assert.equal(dossier.compositeIntelligence.compositeScore, 70);

  // Provenance trail records unavailable reliability status
  const unavailableProvenance = dossier.provenanceTrail.filter(
    (item) => item.reliabilityStatus === "unavailable"
  );
  assert.equal(unavailableProvenance.length, 5);
});
