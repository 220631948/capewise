/**
 * ============================================================
 * FILE: src/server/services/parcelLookupAdapter.ts
 * PURPOSE:
 *   Shared server-side parcel lookup adapter for CapeWise agent engines.
 *   Resolves single Cape Town parcels by WGS84 [lng, lat] coordinates or
 *   erf number via the live-first cadastre resolver while enforcing strict
 *   coordinate validation and recursive POPIA PII scrubbing.
 *
 * RESPONSIBILITIES:
 *   - Fail closed on non-finite, out-of-bounds, or Null-Island [0, 0]
 *     coordinates before invoking upstream cadastre endpoints.
 *   - Delegate coordinate and erf lookups to src/services/liveCadastreResolver.ts
 *     with live-first resolution and fail-closed demo gating.
 *   - Recursively scrub owner and personal identifier fields from returned
 *     GeoJSON Feature properties via geminiService.scrubParcelData (POPIA).
 *   - Preserve canonical live and demo provenance fields on returned Features.
 *
 * ARCHITECTURE ROLE:
 *   Shared pure-TypeScript server parcel-lookup boundary consumed by:
 *   - server.ts (POST /api/agent/run and createAgentStreamHandlers wiring)
 *   - src/server/routes/agentStreamRoutes.ts (POST /api/agent/stream)
 *   - src/mcp/capewiseMcpServer.ts (MCP agent engineDeps.parcelLookup)
 *   Intentionally free of Express, Firebase, and MCP SDK imports.
 *
 * KEY ELEMENTS:
 *   - AgentParcelLookupAdapterOptions
 *   - assertValidParcelCoordinates(lon, lat)
 *   - scrubPayloadDeep(value, depth?)
 *   - createAgentParcelLookupAdapter(options?)
 *
 * DEPENDENCIES:
 *   - ../../agent-core/types.ts (AgentEngineDeps, Feature)
 *   - ../../services/geminiService.ts (geminiService.scrubParcelData)
 *   - ../../services/liveCadastreResolver.ts (resolveParcelByCoords,
 *     resolveParcelByErf, DEMO_CADASTRE_PROVENANCE_FIELDS, LiveCadastreResolverDeps)
 *   - ../../utils/coordinateGuards.ts (assertValidLngLat, NULL_ISLAND_EPSILON_1E3)
 *
 * DATA FLOW:
 *   Input: { erfNo?: string; lngLat?: [number, number] } + AgentToolContext
 *   Output: POPIA-scrubbed GeoJSON Feature with provenance, or null on miss.
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Extracted shared parcel lookup adapter from
 *     src/mcp/capewiseMcpServer.ts so HTTP agent routes and MCP share one
 *     POPIA-safe, coordinate-validated implementation.
 *
 * AI AGENT NOTES:
 *   - Never bypass coordinate validation or POPIA scrubbing before returning
 *     a GeoJSON Feature.
 *   - Never import Express, Firebase, or MCP SDK modules here.
 * ============================================================
 */

import type { AgentEngineDeps, Feature } from '../../agent-core/types.ts';
import { geminiService } from '../../services/geminiService.ts';
import {
  DEMO_CADASTRE_PROVENANCE_FIELDS,
  resolveParcelByCoords,
  resolveParcelByErf,
  type LiveCadastreResolverDeps,
} from '../../services/liveCadastreResolver.ts';
import {
  NULL_ISLAND_EPSILON_1E3,
  assertValidLngLat,
} from '../../utils/coordinateGuards.ts';

export interface AgentParcelLookupAdapterOptions {
  /** Optional live cadastre resolver dependency overrides (primarily for MCP or hermetic tests). */
  resolverDeps?: LiveCadastreResolverDeps;
  /**
   * Optional custom coordinate assertion hook (e.g. MCP's assertValidCoordinates
   * which throws McpError). Defaults to strict EPSG:4326 + Null-Island validation.
   */
  assertCoordinates?: (lon: unknown, lat: unknown) => [number, number];
}

/**
 * Validates that [lon, lat] are finite WGS84 EPSG:4326 coordinates and not
 * within the Null-Island [0, 0] exclusion zone. Fails closed with an Error.
 */
export function assertValidParcelCoordinates(
  lon: unknown,
  lat: unknown,
): [number, number] {
  if (
    typeof lon !== 'number' ||
    typeof lat !== 'number' ||
    !Number.isFinite(lon) ||
    !Number.isFinite(lat)
  ) {
    throw new Error(
      `SpatialBoundaryFailure: Coordinates [${String(lon)}, ${String(lat)}] must be finite numbers.`,
    );
  }
  assertValidLngLat([lon, lat], {
    tolerance: NULL_ISLAND_EPSILON_1E3,
    messages: {
      nonFinite: (x, y) =>
        `SpatialBoundaryFailure: Coordinates [${x}, ${y}] must be finite numbers.`,
      nullIsland: () =>
        'SpatialThresholdFailure: Null-Island coordinates [0,0] strictly rejected.',
      outOfBounds: (x, y) =>
        `SpatialBoundaryFailure: Coordinates [${x}, ${y}] fall outside valid WGS84 EPSG:4326 bounds [-180..180, -90..90].`,
    },
  });
  return [lon, lat];
}

/**
 * Recursively scrubs owner and personal identifier fields from outbound
 * parcel and dossier payloads via geminiService.scrubParcelData (POPIA).
 */
export function scrubPayloadDeep<T>(value: T, depth = 0): T {
  if (depth > 8 || value === null || value === undefined || typeof value !== 'object') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => scrubPayloadDeep(item, depth + 1)) as unknown as T;
  }
  const scrubbed = geminiService.scrubParcelData(value as Record<string, unknown>) as Record<
    string,
    unknown
  >;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(scrubbed)) {
    out[k] = scrubPayloadDeep(v, depth + 1);
  }
  return out as T;
}

/**
 * Creates a shared POPIA-safe, coordinate-validated AgentEngineDeps['parcelLookup']
 * adapter backed by the live-first Cape Town cadastre resolver.
 */
export function createAgentParcelLookupAdapter(
  options: AgentParcelLookupAdapterOptions = {},
): NonNullable<AgentEngineDeps['parcelLookup']> {
  const resolverDeps = options.resolverDeps;
  const assertCoordinates = options.assertCoordinates ?? assertValidParcelCoordinates;

  return async (input) => {
    if (input.lngLat) {
      const [lng, lat] = assertCoordinates(input.lngLat[0], input.lngLat[1]);
      const byCoords = await resolveParcelByCoords(lng, lat, resolverDeps);
      if (byCoords) {
        const scrubbedProps = scrubPayloadDeep(byCoords.feature.properties);
        return {
          type: 'Feature',
          id: byCoords.feature.id,
          geometry: byCoords.feature.geometry,
          properties: byCoords.isDemoFixture
            ? { ...scrubbedProps, ...DEMO_CADASTRE_PROVENANCE_FIELDS }
            : { ...scrubbedProps, provenance: byCoords.provenance },
        } as Feature;
      }
    }

    if (input.erfNo && input.erfNo.trim().length > 0) {
      const cleanErf = input.erfNo.trim();
      const byErf = await resolveParcelByErf(cleanErf, resolverDeps);
      if (byErf) {
        if (byErf.coordinates) {
          assertCoordinates(byErf.coordinates[0], byErf.coordinates[1]);
        }
        const scrubbedProps = scrubPayloadDeep(byErf.rawProperties);
        return {
          type: 'Feature',
          id: byErf.id,
          geometry: byErf.geometry,
          properties: byErf.isDemoFixture
            ? {
                ...scrubbedProps,
                erfNumber: byErf.erfNumber,
                ...(byErf.coordinates ? { center: byErf.coordinates } : {}),
                ...DEMO_CADASTRE_PROVENANCE_FIELDS,
              }
            : {
                ...scrubbedProps,
                erfNumber: byErf.erfNumber,
                provenance: byErf.provenance,
              },
        } as Feature;
      }
    }

    return null;
  };
}
