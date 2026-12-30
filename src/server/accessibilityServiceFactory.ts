/**
 * ============================================================
 * FILE: src/server/accessibilityServiceFactory.ts
 * PURPOSE:
 *   Server-only factory that wires AccessibilityScorecardService with
 *   the private internal ValhallaNetworkProvider and the locally indexed
 *   LocalAmenityCatalog.
 *
 * RESPONSIBILITIES:
 *   - Read VALHALLA_ROUTING_URL, VALHALLA_NETWORK_VERSION,
 *     ACCESSIBILITY_ROUTING_TIMEOUT_MS, and ACCESSIBILITY_AMENITY_CATALOG_PATH
 *   - Load a prebuilt local amenity catalog snapshot from disk when configured
 *   - Fail closed (networkProvider undefined -> status: 'unavailable') when
 *     VALHALLA_ROUTING_URL is unset or invalid
 *
 * ARCHITECTURE ROLE:
 *   Host composition root imported by server.ts for POST /api/accessibility/scorecard,
 *   GET /api/planning/accessibility/:id, and GET /api/planning/parcel/:id/potential.
 *
 * KEY ELEMENTS:
 *   - createConfiguredAccessibilityScorecardService
 *   - ConfiguredAccessibilityServices
 *
 * DEPENDENCIES:
 *   - node:fs, node:path
 *   - @/services/urban/AccessibilityScorecardService
 *   - @/services/urban/ValhallaNetworkProvider
 *   - @/services/urban/LocalAmenityCatalog
 *   - @/services/geospatialProviders/OsmTransportProvider
 *
 * DATA FLOW:
 *   Input: process.env configuration + optional fetchImpl override.
 *   Output: configured AccessibilityScorecardService, routing provider, and catalog.
 *
 * CHANGE NOTES:
 *   - Created 2026-12-29 for self-hosted Cape Town pedestrian routing engine.
 *
 * AI AGENT NOTES:
 *   - Server-only module (uses node:fs). Never import from client React code.
 * ============================================================
 */

import fs from 'node:fs';
import path from 'node:path';
import { AccessibilityScorecardService } from '../services/urban/AccessibilityScorecardService';
import {
  DEFAULT_WESTERN_CAPE_NETWORK_VERSION,
  ValhallaNetworkProvider
} from '../services/urban/ValhallaNetworkProvider';
import { createConfiguredNetworkProviderFromEnv } from '../services/urban/HostedRoutingNetworkProvider';
import {
  LocalAmenityCatalog,
  type LocalAmenityCatalogSnapshot
} from '../services/urban/LocalAmenityCatalog';
import { OsmTransportProvider } from '../services/geospatialProviders/OsmTransportProvider';
import type { AccessibilityNetworkProvider } from '../types/accessibilityScorecard';

export interface ConfiguredAccessibilityServices {
  service: AccessibilityScorecardService;
  routingProvider: AccessibilityNetworkProvider | null;
  amenityCatalog: LocalAmenityCatalog;
}

export interface AccessibilityServiceFactoryOptions {
  env?: Record<string, string | undefined>;
  fetchImpl?: typeof fetch;
}

function loadCatalogSnapshotFromDisk(catalogPath: string): LocalAmenityCatalogSnapshot | undefined {
  try {
    const resolved = path.resolve(catalogPath);
    if (!fs.existsSync(resolved)) return undefined;
    const parsed = JSON.parse(fs.readFileSync(resolved, 'utf8')) as Partial<LocalAmenityCatalogSnapshot>;
    if (!Array.isArray(parsed.amenities)) return undefined;
    return {
      version: typeof parsed.version === 'string' ? parsed.version : DEFAULT_WESTERN_CAPE_NETWORK_VERSION,
      refreshedAt: typeof parsed.refreshedAt === 'string' ? parsed.refreshedAt : new Date().toISOString(),
      sourceAttribution:
        typeof parsed.sourceAttribution === 'string'
          ? parsed.sourceAttribution
          : '© OpenStreetMap contributors (ODbL 1.0); City of Cape Town Open Data',
      amenities: parsed.amenities
    };
  } catch {
    return undefined;
  }
}

export function createConfiguredAccessibilityScorecardService(
  options: AccessibilityServiceFactoryOptions = {}
): ConfiguredAccessibilityServices {
  const env = options.env ?? process.env;
  const routingUrl = env.VALHALLA_ROUTING_URL?.trim();
  const networkVersion = env.VALHALLA_NETWORK_VERSION?.trim() || DEFAULT_WESTERN_CAPE_NETWORK_VERSION;
  const parsedTimeout = Number(env.ACCESSIBILITY_ROUTING_TIMEOUT_MS);
  const timeoutMs = Number.isFinite(parsedTimeout) && parsedTimeout > 0 ? parsedTimeout : 250;

  let routingProvider: AccessibilityNetworkProvider | null = null;
  if (routingUrl) {
    try {
      routingProvider = new ValhallaNetworkProvider({
        baseUrl: routingUrl,
        networkVersion,
        fetchImpl: options.fetchImpl
      });
    } catch {
      // Fail closed: leave routingProvider null so scorecard returns status: 'unavailable'.
      routingProvider = null;
    }
  } else {
    routingProvider = createConfiguredNetworkProviderFromEnv(env) ?? null;
  }

  const catalogPath = env.ACCESSIBILITY_AMENITY_CATALOG_PATH?.trim();
  const snapshot = catalogPath ? loadCatalogSnapshotFromDisk(catalogPath) : undefined;
  const transportProvider = new OsmTransportProvider();
  const amenityCatalog = new LocalAmenityCatalog({
    snapshot,
    transportProvider
  });

  const service = new AccessibilityScorecardService({
    networkProvider: routingProvider ?? undefined,
    timeoutMs,
    transportProvider,
    amenityCatalog,
    networkVersion
  });

  return {
    service,
    routingProvider,
    amenityCatalog
  };
}
