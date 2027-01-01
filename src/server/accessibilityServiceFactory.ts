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
import {
  AccessibilityHealthMonitor,
  type AccessibilityHealthMonitorOptions
} from './accessibilityHealthMonitor';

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
  healthMonitor: AccessibilityHealthMonitor;
}

export interface AccessibilityServiceFactoryOptions {
  env?: Record<string, string | undefined>;
  fetchImpl?: typeof fetch;
  logger?: Pick<Console, 'warn' | 'error'>;
  healthMonitorOptions?: Partial<
    Omit<
      AccessibilityHealthMonitorOptions,
      'routingProvider' | 'amenityCatalog' | 'routingConfigError' | 'catalogConfigError'
    >
  >;
  cacheMaxEntries?: number;
  cacheTtlMs?: number;
  now?: () => number;
}

interface CatalogLoadResult {
  snapshot?: LocalAmenityCatalogSnapshot;
  error?: string;
}

function loadCatalogSnapshotFromDisk(catalogPath: string): CatalogLoadResult {
  const resolved = path.resolve(catalogPath);
  try {
    if (!fs.existsSync(resolved)) {
      return { error: `Amenity catalog snapshot not found at ${resolved}.` };
    }
    const parsed = JSON.parse(fs.readFileSync(resolved, 'utf8')) as Partial<LocalAmenityCatalogSnapshot>;
    if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.amenities)) {
      return { error: `Amenity catalog snapshot at ${resolved} is missing a valid amenities array.` };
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
      }
    };
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    return { error: `Failed to read or parse amenity catalog snapshot at ${resolved}: ${detail}` };
  }
}

export { DEFAULT_ACCESSIBILITY_ROUTING_TIMEOUT_MS };

export function createConfiguredAccessibilityScorecardService(
  options: AccessibilityServiceFactoryOptions = {}
): ConfiguredAccessibilityServices {
  const env = options.env ?? process.env;
  const logger = options.logger ?? console;
  const strictStartup = env.ACCESSIBILITY_STRICT_STARTUP?.trim().toLowerCase() === 'true';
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
    } catch (err) {
      const reason = err instanceof Error ? err.message : 'Invalid VALHALLA_ROUTING_URL configuration.';
      routingConfigError = reason;
      if (strictStartup) {
        logger.error('[ACCESSIBILITY_STARTUP]', {
          event: 'invalid_routing_url',
          setting: 'VALHALLA_ROUTING_URL',
          strictStartup: true,
          reason
        });
        throw new Error(`Accessibility strict startup failed: ${reason}`, { cause: err });
      }
      // Fail closed: leave routingProvider null so scorecard returns status: 'unavailable'.
      logger.warn('[ACCESSIBILITY_STARTUP]', {
        event: 'invalid_routing_url',
        setting: 'VALHALLA_ROUTING_URL',
        strictStartup: false,
        reason,
        fallback: 'routingProvider=null'
      });
      routingProvider = null;
    }
  }

  const catalogPath = env.ACCESSIBILITY_AMENITY_CATALOG_PATH?.trim();
  const catalogSnapshotConfigured = Boolean(catalogPath);
  let snapshot: LocalAmenityCatalogSnapshot | undefined;
  let catalogConfigError: string | null = null;
  if (catalogPath) {
    const loadResult = loadCatalogSnapshotFromDisk(catalogPath);
    if (loadResult.error) {
      catalogConfigError = loadResult.error;
      if (strictStartup) {
        logger.error('[ACCESSIBILITY_STARTUP]', {
          event: 'invalid_catalog_snapshot',
          setting: 'ACCESSIBILITY_AMENITY_CATALOG_PATH',
          strictStartup: true,
          catalogPath: path.resolve(catalogPath),
          reason: loadResult.error
        });
        throw new Error(`Accessibility strict startup failed: ${loadResult.error}`);
      }
      logger.warn('[ACCESSIBILITY_STARTUP]', {
        event: 'invalid_catalog_snapshot',
        setting: 'ACCESSIBILITY_AMENITY_CATALOG_PATH',
        strictStartup: false,
        catalogPath: path.resolve(catalogPath),
        reason: loadResult.error,
        fallback: 'lazy_catalog_refresh'
      });
    } else {
      snapshot = loadResult.snapshot;
    }
  }

  const transportProvider = new OsmTransportProvider();
  const amenityCatalog = new LocalAmenityCatalog({
    ...(snapshot ? { snapshot } : {}),
    transportProvider
  });

  const healthMonitor = new AccessibilityHealthMonitor({
    routingProvider,
    amenityCatalog,
    routingConfigError,
    catalogConfigError,
    logger,
    ...options.healthMonitorOptions
  });

  const rawService = new AccessibilityScorecardService({
    networkProvider: routingProvider ?? undefined,
    timeoutMs,
    transportProvider,
    amenityCatalog,
    networkVersion,
    onRoutingTimeout: (event) => healthMonitor.recordTimeout(event)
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
      catalogSnapshotLoaded: Boolean(snapshot),
      catalogLoadError: catalogConfigError
    },
    healthMonitor
  };
}
