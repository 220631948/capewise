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
import {
  AccessibilityScorecardService,
  DEFAULT_ACCESSIBILITY_ROUTING_TIMEOUT_MS
} from '../services/urban/AccessibilityScorecardService';
import {
  CachedAccessibilityScorecardService,
  DEFAULT_ACCESSIBILITY_CACHE_MAX_ENTRIES,
  DEFAULT_ACCESSIBILITY_CACHE_TTL_MS
} from '../services/urban/CachedAccessibilityScorecardService';
import {
  DEFAULT_WESTERN_CAPE_NETWORK_VERSION,
  ValhallaNetworkProvider
} from '../services/urban/ValhallaNetworkProvider';
import {
  LocalAmenityCatalog,
  type LocalAmenityCatalogSnapshot
} from '../services/urban/LocalAmenityCatalog';
import { OsmTransportProvider } from '../services/geospatialProviders/OsmTransportProvider';

export interface AccessibilityStartupMetadata {
  routingConfigured: boolean;
  routingConfigError: string | null;
  networkVersion: string;
  timeoutMs: number;
  catalogSnapshotConfigured: boolean;
  catalogSnapshotLoaded: boolean;
  catalogLoadError: string | null;
}

export interface ConfiguredAccessibilityServices {
  service: CachedAccessibilityScorecardService;
  rawService: AccessibilityScorecardService;
  routingProvider: ValhallaNetworkProvider | null;
  amenityCatalog: LocalAmenityCatalog;
  metadata: AccessibilityStartupMetadata;
}

export interface AccessibilityServiceFactoryOptions {
  env?: Record<string, string | undefined>;
  fetchImpl?: typeof fetch;
  logger?: Pick<Console, 'warn' | 'error'>;
  cacheMaxEntries?: number;
  cacheTtlMs?: number;
  now?: () => number;
}

interface CatalogSnapshotLoadResult {
  snapshot: LocalAmenityCatalogSnapshot | null;
  error: string | null;
}

function loadCatalogSnapshotFromDisk(
  catalogPath: string,
  logger: Pick<Console, 'warn' | 'error'>
): CatalogSnapshotLoadResult {
  try {
    const resolved = path.resolve(catalogPath);
    if (!fs.existsSync(resolved)) {
      const reason = 'Catalog snapshot file does not exist.';
      logger.warn(
        '[ACCESSIBILITY_STARTUP] Amenity catalog snapshot not found; falling back to live municipal catalog refresh.',
        { setting: 'ACCESSIBILITY_AMENITY_CATALOG_PATH', reason }
      );
      return { snapshot: null, error: reason };
    }
    const parsed = JSON.parse(fs.readFileSync(resolved, 'utf8')) as Partial<LocalAmenityCatalogSnapshot>;
    if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.amenities)) {
      const reason = 'Catalog snapshot JSON must contain an amenities array.';
      logger.warn(
        '[ACCESSIBILITY_STARTUP] Invalid amenity catalog snapshot schema; falling back to live municipal catalog refresh.',
        { setting: 'ACCESSIBILITY_AMENITY_CATALOG_PATH', reason }
      );
      return { snapshot: null, error: reason };
    }
    return {
      snapshot: {
        version: typeof parsed.version === 'string' ? parsed.version : DEFAULT_WESTERN_CAPE_NETWORK_VERSION,
        refreshedAt: typeof parsed.refreshedAt === 'string' ? parsed.refreshedAt : new Date().toISOString(),
        sourceAttribution:
          typeof parsed.sourceAttribution === 'string'
            ? parsed.sourceAttribution
            : '© OpenStreetMap contributors (ODbL 1.0); City of Cape Town Open Data',
        amenities: parsed.amenities
      },
      error: null
    };
  } catch (error) {
    const reason = error instanceof Error ? error.message : 'Failed to read or parse catalog snapshot.';
    logger.warn(
      '[ACCESSIBILITY_STARTUP] Failed to load amenity catalog snapshot; falling back to live municipal catalog refresh.',
      { setting: 'ACCESSIBILITY_AMENITY_CATALOG_PATH', reason }
    );
    return { snapshot: null, error: reason };
  }
}

export function createConfiguredAccessibilityScorecardService(
  options: AccessibilityServiceFactoryOptions = {}
): ConfiguredAccessibilityServices {
  const env = options.env ?? process.env;
  const logger = options.logger ?? console;
  const routingUrl = env.VALHALLA_ROUTING_URL?.trim();
  const networkVersion = env.VALHALLA_NETWORK_VERSION?.trim() || DEFAULT_WESTERN_CAPE_NETWORK_VERSION;
  const parsedTimeout = Number(env.ACCESSIBILITY_ROUTING_TIMEOUT_MS);
  const timeoutMs =
    Number.isFinite(parsedTimeout) && parsedTimeout > 0
      ? parsedTimeout
      : DEFAULT_ACCESSIBILITY_ROUTING_TIMEOUT_MS;

  const routingConfigured = Boolean(routingUrl);
  let routingProvider: ValhallaNetworkProvider | null = null;
  let routingConfigError: string | null = null;
  if (routingUrl) {
    try {
      routingProvider = new ValhallaNetworkProvider({
        baseUrl: routingUrl,
        networkVersion,
        fetchImpl: options.fetchImpl
      });
    } catch (error) {
      // Fail closed: leave routingProvider null so scorecard returns status: 'unavailable'.
      routingConfigError =
        error instanceof Error ? error.message : 'Invalid VALHALLA_ROUTING_URL configuration.';
      logger.error(
        '[ACCESSIBILITY_STARTUP] Invalid VALHALLA_ROUTING_URL; pedestrian routing disabled (fail-closed).',
        { setting: 'VALHALLA_ROUTING_URL', reason: routingConfigError }
      );
      routingProvider = null;
    }
  }

  const catalogPath = env.ACCESSIBILITY_AMENITY_CATALOG_PATH?.trim();
  const catalogSnapshotConfigured = Boolean(catalogPath);
  const catalogLoad = catalogPath
    ? loadCatalogSnapshotFromDisk(catalogPath, logger)
    : { snapshot: null, error: null };
  const transportProvider = new OsmTransportProvider();
  const amenityCatalog = new LocalAmenityCatalog({
    ...(catalogLoad.snapshot ? { snapshot: catalogLoad.snapshot } : {}),
    transportProvider
  });

  const rawService = new AccessibilityScorecardService({
    networkProvider: routingProvider ?? undefined,
    timeoutMs,
    transportProvider,
    amenityCatalog,
    networkVersion
  });

  const parsedMaxEntries = Number(env.ACCESSIBILITY_CACHE_MAX_ENTRIES);
  const maxEntries =
    options.cacheMaxEntries ??
    (Number.isFinite(parsedMaxEntries) && parsedMaxEntries > 0
      ? parsedMaxEntries
      : DEFAULT_ACCESSIBILITY_CACHE_MAX_ENTRIES);

  const parsedTtlMs = Number(env.ACCESSIBILITY_CACHE_TTL_MS);
  const ttlMs =
    options.cacheTtlMs ??
    (Number.isFinite(parsedTtlMs) && parsedTtlMs > 0
      ? parsedTtlMs
      : DEFAULT_ACCESSIBILITY_CACHE_TTL_MS);

  const service = new CachedAccessibilityScorecardService(rawService, {
    maxEntries,
    ttlMs,
    networkVersion,
    now: options.now
  });

  return {
    service,
    rawService,
    routingProvider,
    amenityCatalog,
    metadata: {
      routingConfigured,
      routingConfigError,
      networkVersion,
      timeoutMs,
      catalogSnapshotConfigured,
      catalogSnapshotLoaded: Boolean(catalogLoad.snapshot),
      catalogLoadError: catalogLoad.error
    }
  };
}
