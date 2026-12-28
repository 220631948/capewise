/**
 * ============================================================
 * FILE: src/components/map/__tests__/PropertySpatialContextCard.unit.test.tsx
 * PURPOSE:
 *   Unit tests verifying PropertySpatialContextCard renders consistent outage
 *   banners for unavailable providers and safely displays an unmeasured-NDVI
 *   notice when earthObservation.ndvi is null / ndviMeasured is false.
 *
 * RESPONSIBILITIES:
 *   - Assert unmeasured-NDVI state renders without runtime crash and shows clear notice
 *   - Assert unavailable provider states render accessible outage notices
 *
 * ARCHITECTURE ROLE:
 *   Deterministic JSDOM component unit test executed via node:test + tsx.
 *
 * KEY ELEMENTS:
 *   - node:test cases mounting PropertySpatialContextCard in JSDOM with mocked fetch
 *
 * DEPENDENCIES:
 *   - react, react-dom/client, jsdom, node:assert/strict, node:test
 *   - ../PropertySpatialContextCard
 *
 * DATA FLOW:
 *   Input:  Mocked /api/context/property-dossier response with unmeasured NDVI and unavailable providers
 *   Output: Verified DOM unmeasured-NDVI and outage banners
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created for OSINT reliability envelope UI verification.
 * ============================================================
 */

import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { JSDOM } from "jsdom";
import assert from "node:assert/strict";
import test from "node:test";
import { PropertySpatialContextCard } from "../PropertySpatialContextCard";
import type { PropertySpatialDossier } from "@/services/PropertySpatialContextService";
import type { ErfRecord } from "@/types/spatial";

async function flushMicrotasks(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 15));
  });
}

function setupDom(): {
  container: HTMLElement;
  root: Root;
  cleanup: () => void;
} {
  const dom = new JSDOM("<!doctype html><html><body><div id='root'></div></body></html>", {
    url: "http://localhost:5173/",
  });
  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevActEnv = (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT;

  (globalThis as Record<string, unknown>).window = dom.window;
  (globalThis as Record<string, unknown>).document = dom.window.document;
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

  const container = dom.window.document.getElementById("root")!;
  const root = createRoot(container);

  return {
    container,
    root,
    cleanup: () => {
      act(() => {
        root.unmount();
      });
      (globalThis as Record<string, unknown>).window = prevWindow;
      (globalThis as Record<string, unknown>).document = prevDocument;
      (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = prevActEnv;
    },
  };
}

test("PropertySpatialContextCard safely renders unmeasured NDVI notice and unavailable provider banners", async () => {
  const prevFetch = globalThis.fetch;

  const mockDossier: PropertySpatialDossier = {
    propertyIdentity: {
      erfNumber: "9876",
      suburb: "Gardens",
      address: "10 Kloof St, Gardens",
      coordinates: [18.414, -33.931],
      assembledAt: "2026-12-28T00:00:00Z",
    },
    statutoryPlanning: {
      zoningCode: "SR1",
      zoningDescription: "Single Residential 1",
      municipalValuationZar: 4_200_000,
      estimatedMonthlyRatesZar: 2_450,
      applicableRebateZar: 315,
      statutoryRatesBand: "Residential FY2025/26",
    },
    environmentalContext: {
      weather: null,
      fireRisk: null,
      seismicRisk: null,
      earthObservation: {
        parcelCoordinates: [18.414, -33.931],
        bbox: [18.412, -33.933, 18.416, -33.929],
        sceneId: "S2A_34HBH_20261220",
        acquisitionDate: "2026-12-20T08:40:00Z",
        cloudCoverPercent: 5.2,
        fallbackApplied: false,
        ndvi: null,
        ndviMeasured: false,
        ndviUnavailableReason: "Pixel-level vegetation sampling is not configured for this parcel.",
        reflectanceRed: null,
        reflectanceNir: null,
        canopyHealthRating: null,
        canopyHealthDescription: null,
        urbanHeatResilienceIndex: null,
        urbanHeatResilienceDescription: null,
        burnScarRiskTier: null,
        burnScarRiskDescription: null,
        lifecycleStatus: "LIVE",
        status: "ok",
        measurementState: "unmeasured",
        retrievedAt: "2026-12-28T00:00:00Z",
        attribution: "Copernicus Sentinel-2",
      },
      floodVulnerabilityIndex: "LOW",
    },
    transportAccessibility: null,
    compositeIntelligence: {
      compositeScore: 50,
      primaryRiskFlags: [],
      primaryOpportunities: [],
    },
    provenanceTrail: [
      {
        layer: "Atmospheric Telemetry",
        source: "Open-Meteo",
        license: "CC BY 4.0",
        attribution: "Open-Meteo",
        lifecycleState: "UNAVAILABLE",
        reliabilityStatus: "unavailable",
        error: "Weather service temporarily unreachable",
        retrievedAt: "2026-12-28T00:00:00Z",
        confidence: "INFERRED",
      },
    ],
    providerReliability: {
      weather: {
        status: "unavailable",
        measurementState: "unavailable",
        data: null,
        provenance: {
          providerId: "open-meteo",
          source: "Open-Meteo",
          attribution: "Open-Meteo",
          retrievedAt: "2026-12-28T00:00:00Z",
          lifecycleState: "UNAVAILABLE",
        },
        error: {
          code: "OSINT_UPSTREAM_HTTP_ERROR",
          message: "Weather service temporarily unreachable",
          statusCode: 503,
        },
      },
      fireRisk: {
        status: "unavailable",
        measurementState: "unavailable",
        data: null,
        provenance: {
          providerId: "nasa-firms",
          source: "NASA FIRMS",
          attribution: "NASA",
          retrievedAt: "2026-12-28T00:00:00Z",
          lifecycleState: "UNAVAILABLE",
        },
        error: {
          code: "OSINT_TIMEOUT",
          message: "Wildfire feed timed out",
        },
      },
      seismicRisk: {
        status: "unavailable",
        measurementState: "unavailable",
        data: null,
        provenance: {
          providerId: "usgs-seismic",
          source: "USGS",
          attribution: "USGS",
          retrievedAt: "2026-12-28T00:00:00Z",
          lifecycleState: "UNAVAILABLE",
        },
      },
      transportAccessibility: {
        status: "unavailable",
        measurementState: "unavailable",
        data: null,
        provenance: {
          providerId: "osm-overpass",
          source: "OpenStreetMap",
          attribution: "OpenStreetMap",
          retrievedAt: "2026-12-28T00:00:00Z",
          lifecycleState: "UNAVAILABLE",
        },
      },
      earthObservation: {
        status: "ok",
        measurementState: "unmeasured",
        data: null,
        provenance: {
          providerId: "stac-sentinel2",
          source: "Copernicus Sentinel-2",
          attribution: "Copernicus Sentinel-2",
          retrievedAt: "2026-12-28T00:00:00Z",
          lifecycleState: "LIVE",
        },
      },
    },
  };

  globalThis.fetch = (async () =>
    new Response(JSON.stringify(mockDossier), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    })) as typeof fetch;

  const feature = {
    erfNumber: "9876",
    suburb: "Gardens",
    address: "10 Kloof St, Gardens",
    zoning: "SR1",
    center: [18.414, -33.931],
  } as unknown as ErfRecord;

  const { container, root, cleanup } = setupDom();

  try {
    act(() => {
      root.render(<PropertySpatialContextCard feature={feature} />);
    });
    await flushMicrotasks();

    const text = container.textContent ?? "";
    assert.ok(
      text.includes("Vegetation index not measured") || text.includes("Not measured"),
      "Expected unmeasured vegetation index notice when ndvi is null"
    );
    assert.ok(
      text.includes("Weather service unavailable"),
      "Expected outage notice for unavailable providers"
    );
  } finally {
    cleanup();
    globalThis.fetch = prevFetch;
  }
});
