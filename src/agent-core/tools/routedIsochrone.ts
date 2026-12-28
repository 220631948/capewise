/**
 * ============================================================
 * FILE: src/agent-core/tools/routedIsochrone.ts
 * PURPOSE:
 *   Tier-1 agent tool that computes street-network walking isochrones
 *   (5, 10, and 15 minute contours) via the injected AccessibilityNetworkProvider
 *   routing adapter (Valhalla, OSRM, or OpenRouteService).
 *
 * RESPONSIBILITIES:
 *   - Enforce EPSG:4326 [lng, lat] bounds and reject Null-Island [0, 0]
 *     before calling the routing provider.
 *   - Declare the configured routing engine host in tool.egress.
 *   - Validate returned 5, 10, and 15 minute GeoJSON Polygon features.
 *   - Emit a Tier-1 EvidenceItem with networkVersion provenance when available.
 *   - Never fall back to radial circles or synthetic polygons when the routing
 *     provider is unconfigured, unreachable, or times out.
 *
 * ARCHITECTURE ROLE:
 *   Registered as 'routed_isochrone' in src/agent-core/tools/registry.ts.
 *   Pure TypeScript, framework-free; consumes deps.routingProvider.
 *
 * KEY ELEMENTS:
 *   - RoutedIsochroneToolInput
 *   - RoutedIsochroneToolOutput
 *   - createRoutedIsochroneTool(deps)
 *
 * DEPENDENCIES:
 *   - ../types (AgentEngineDeps, AgentToolContext, CapeWiseTool, EvidenceItem, LngLat, ToolResult)
 *   - ../../types/accessibilityScorecard (AccessibilityMinutes, NetworkContourSet)
 *
 * DATA FLOW:
 *   Input:  { origin: [lng, lat], minutes?, mode?, timeoutMs? }
 *   Output: ToolResult with 5/10/15-min GeoJSON contours and Tier-1 EvidenceItem,
 *           or explicit unavailable/timeout result with contours: null and evidence: [].
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial implementation wired through AgentEngineDeps.routingProvider.
 *
 * AI AGENT NOTES:
 *   - Never synthesize radial circles or straight-line buffers as fallback.
 *   - Coordinates are strictly EPSG:4326 [longitude, latitude].
 * ============================================================
 */

import type { Feature, FeatureCollection, Polygon } from 'geojson';
import type {
  AgentEngineDeps,
  AgentToolContext,
  CapeWiseTool,
  EvidenceItem,
  LngLat,
  ToolResult,
} from '../types';
import type {
  AccessibilityMinutes,
  NetworkContourSet,
} from '../../types/accessibilityScorecard';

export interface RoutedIsochroneToolInput {
  origin?: LngLat;
  center?: LngLat;
  minutes?: AccessibilityMinutes[];
  mode?: 'walking';
  timeoutMs?: number;
}

export interface RoutedIsochroneToolOutput {
  status: 'available' | 'unavailable' | 'timeout';
  origin: LngLat;
  mode: 'walking';
  networkVersion: string;
  contours: NetworkContourSet | null;
  featureCollection: FeatureCollection<Polygon> | null;
  reason?: string;
}

const DEFAULT_MINUTES: readonly AccessibilityMinutes[] = [5, 10, 15];
const DEFAULT_TIMEOUT_MS = 5_000;

function extractHostFromUrl(raw?: string): string | null {
  if (!raw || !raw.trim()) return null;
  try {
    return new URL(raw.trim()).hostname.toLowerCase();
  } catch {
    return null;
  }
}

function resolveRoutingHost(deps: AgentEngineDeps): string | null {
  if (deps.routingHost?.trim()) {
    return deps.routingHost.trim().toLowerCase();
  }
  const providerWithHost = deps.routingProvider as
    | (NonNullable<AgentEngineDeps['routingProvider']> & { host?: string; baseUrl?: string })
    | undefined;
  if (providerWithHost?.host?.trim()) {
    return providerWithHost.host.trim().toLowerCase();
  }
  if (providerWithHost?.baseUrl) {
    const parsed = extractHostFromUrl(providerWithHost.baseUrl);
    if (parsed) return parsed;
  }
  if (typeof process !== 'undefined' && process.env) {
    const envUrl =
      process.env.ROUTING_ENGINE_URL ||
      process.env.VALHALLA_URL ||
      process.env.OSRM_URL ||
      process.env.OPENROUTESERVICE_URL;
    return extractHostFromUrl(envUrl);
  }
  return null;
}

function assertValidOrigin(origin: LngLat): void {
  if (!Array.isArray(origin) || origin.length !== 2) {
    throw new Error('origin [lng, lat] is required for routed_isochrone');
  }
  const [lng, lat] = origin;
  if (!Number.isFinite(lng) || !Number.isFinite(lat)) {
    throw new Error('origin coordinates must be finite numbers');
  }
  if (lng < -180 || lng > 180 || lat < -90 || lat > 90) {
    throw new Error(`origin [${lng}, ${lat}] falls outside EPSG:4326 bounds [-180..180, -90..90]`);
  }
  if (Math.abs(lng) < 1e-6 && Math.abs(lat) < 1e-6) {
    throw new Error('Null-Island guardrail: refusing to route isochrones from [0, 0]');
  }
}

function assertValidContourFeature(feature: Feature<Polygon> | undefined, label: string): void {
  if (!feature || feature.type !== 'Feature' || feature.geometry?.type !== 'Polygon') {
    throw new Error(`Invalid contour geometry for ${label}: expected GeoJSON Polygon Feature.`);
  }
  const rings = feature.geometry.coordinates;
  if (!Array.isArray(rings) || rings.length === 0) {
    throw new Error(`Invalid contour geometry for ${label}: missing coordinate rings.`);
  }
  for (const ring of rings) {
    if (!Array.isArray(ring) || ring.length < 4) {
      throw new Error(`Invalid contour geometry for ${label}: ring has fewer than 4 positions.`);
    }
    for (const pos of ring) {
      if (
        !Array.isArray(pos) ||
        pos.length < 2 ||
        !Number.isFinite(pos[0]) ||
        !Number.isFinite(pos[1]) ||
        pos[0] < -180 ||
        pos[0] > 180 ||
        pos[1] < -90 ||
        pos[1] > 90
      ) {
        throw new Error(`Invalid EPSG:4326 coordinate in ${label} contour.`);
      }
      if (Math.abs(pos[0]) < 1e-6 && Math.abs(pos[1]) < 1e-6) {
        throw new Error(`Null-Island coordinate [0, 0] rejected in ${label} contour.`);
      }
    }
  }
}

export function createRoutedIsochroneTool(
  deps: AgentEngineDeps
): CapeWiseTool<RoutedIsochroneToolInput> {
  const host = resolveRoutingHost(deps);

  return {
    name: 'routed_isochrone',
    description:
      'Compute street-network 5, 10, and 15 minute walking isochrone polygons from a configured Valhalla, OSRM, or OpenRouteService routing engine. Never fabricates radial circles when unavailable.',
    inputSchema: {
      type: 'object',
      properties: {
        origin: {
          type: 'array',
          items: { type: 'number' },
          minItems: 2,
          maxItems: 2,
          description: 'Origin coordinate [lng, lat] in EPSG:4326.',
        },
        center: {
          type: 'array',
          items: { type: 'number' },
          minItems: 2,
          maxItems: 2,
          description: 'Alias for origin [lng, lat] in EPSG:4326.',
        },
        minutes: {
          type: 'array',
          items: { type: 'number', enum: [5, 10, 15] },
          description: 'Walking contour intervals in minutes (default [5, 10, 15]).',
        },
        mode: {
          type: 'string',
          enum: ['walking'],
          description: 'Travel mode (walking).',
        },
        timeoutMs: {
          type: 'number',
          description: 'Optional routing timeout bound in milliseconds.',
        },
      },
      required: ['origin'],
    },
    tier: 'spatial',
    costEstimateCent: 0,
    requiresAuth: true,
    egress: host ? [host] : [],
    handler: async (input, ctx: AgentToolContext): Promise<ToolResult> => {
      const origin = input.origin ?? input.center;
      if (!origin) {
        throw new Error('origin [lng, lat] is required for routed_isochrone');
      }
      assertValidOrigin(origin);

      if (!deps.routingProvider) {
        const output: RoutedIsochroneToolOutput = {
          status: 'unavailable',
          origin,
          mode: 'walking',
          networkVersion: 'unconfigured',
          contours: null,
          featureCollection: null,
          reason:
            'No routing network provider (Valhalla, OSRM, or OpenRouteService) is configured; no synthetic radial contour was generated.',
        };
        return {
          content: [
            {
              type: 'text',
              text: `Routed walking isochrones are unavailable at [${origin[0]}, ${origin[1]}]: ${output.reason}`,
            },
            { type: 'json', data: output },
          ],
          evidence: [],
        };
      }

      const timeoutMs =
        typeof input.timeoutMs === 'number' && Number.isFinite(input.timeoutMs) && input.timeoutMs > 0
          ? input.timeoutMs
          : DEFAULT_TIMEOUT_MS;

      const result = await deps.routingProvider.getContours({
        origin,
        minutes: input.minutes && input.minutes.length > 0 ? input.minutes : DEFAULT_MINUTES,
        mode: 'walking',
        timeoutMs,
      });

      if (result.status !== 'available') {
        const output: RoutedIsochroneToolOutput = {
          status: result.status,
          origin,
          mode: 'walking',
          networkVersion: result.networkVersion ?? 'unavailable',
          contours: null,
          featureCollection: null,
          reason: result.reason,
        };
        return {
          content: [
            {
              type: 'text',
              text: `Routed walking isochrones ${result.status} at [${origin[0]}, ${origin[1]}]: ${result.reason} No synthetic radial polygons were generated.`,
            },
            { type: 'json', data: output },
          ],
          evidence: [],
        };
      }

      assertValidContourFeature(result.contours.minutes5, 'minutes5');
      assertValidContourFeature(result.contours.minutes10, 'minutes10');
      assertValidContourFeature(result.contours.minutes15, 'minutes15');

      const featureCollection: FeatureCollection<Polygon> = {
        type: 'FeatureCollection',
        features: [
          result.contours.minutes5,
          result.contours.minutes10,
          result.contours.minutes15,
        ],
      };

      const output: RoutedIsochroneToolOutput = {
        status: 'available',
        origin,
        mode: 'walking',
        networkVersion: result.contours.networkVersion,
        contours: result.contours,
        featureCollection,
      };

      const sourceUrl = host
        ? `https://${host}`
        : `routing://${result.contours.networkVersion}`;

      const evidence: EvidenceItem = {
        id: `${ctx.traceId}:routed_isochrone`,
        source: 'osm-routing',
        sourceUrl,
        toolName: 'routed_isochrone',
        capturedAt: deps.now().toISOString(),
        geometryType: 'polygon',
        confidence: 'high',
        tier: 1,
        assertions: [
          `Street-network 5, 10, and 15 minute walking isochrone contours computed from [${origin[0]}, ${origin[1]}]`,
          `Network provenance: ${result.contours.networkVersion}`,
        ],
      };

      return {
        content: [
          {
            type: 'text',
            text: `Computed street-network 5, 10, and 15 minute walking isochrone polygons from [${origin[0]}, ${origin[1]}] (network: ${result.contours.networkVersion}).`,
          },
          { type: 'json', data: output },
        ],
        evidence: [evidence],
      };
    },
  };
}
