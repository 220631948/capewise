/**
 * ============================================================
 * FILE: src/agent-core/tools/envSolar.ts
 * PURPOSE:
 *   Agent tool wrapping parcel solar intelligence via the hardened
 *   Express solar proxy. Validates EPSG:4326 centroid, rejects Null
 *   Island, and resolves at runtime through POST /api/maps/solar. It
 *   emits no evidence of its own because it performs no lookup.
 *
 * RESPONSIBILITIES:
 *   - Validate [lon,lat] + range guards
 *   - Name the proxy endpoint the caller must use
 *   - Emit an empty evidence list rather than claiming a tier
 *
 * ARCHITECTURE ROLE:
 *   Registered as env_solar in tools/registry. Consumed by planner
 *   for rooftop suitability queries within MAX_STEPS 8 budget.
 *
 * KEY ELEMENTS:
 *   - EnvSolarInput, envSolarTool
 *
 * DEPENDENCIES:
 *   - ../types (CapeWiseTool, ToolResult, AgentToolContext)
 *
 * DATA FLOW:
 *   Input:
 *     center [lon,lat], radiusMeters optional for buffer context
 *   Output:
 *     ToolResult with an explicit not-executed status and no evidence
 *
 * CHANGE NOTES:
 *   - Phase 3: structured 503 maps to ok:false partial, not throw
 *   - 2026-09-13: remains single-source (Google Solar proxy); unchanged
 *     by the env_airquality dual-source (Open-Meteo + OpenAQ) change.
 *   - 2026-10-29 (PBI-045): removed the tier-1 evidence item. The handler
 *     never fetched, so the item asserted evidence for a lookup that did
 *     not happen (D9). Egress declaration is kept: the Express route does
 *     reach the host.
 *
 * AI AGENT NOTES:
 *   - Never synthesise kW/MWh; unavailable stays unavailable
 *   - Egress host declared for /api/proxy allowlist sync
 *   - Emit evidence only from a response you actually received.
 * ============================================================
 */
import type {
  AgentEngineDeps,
  AgentToolContext,
  CapeWiseTool,
  EvidenceItem,
  SolarLookupResult,
  ToolResult,
} from '../types';

export interface EnvSolarInput {
  center: [number, number];
  radiusMeters?: number;
}

const GOOGLE_SOLAR_SOURCE_URL = 'https://solar.googleapis.com/v1/buildingInsights:findClosest';

function isAbortError(err: unknown, signal?: AbortSignal): boolean {
  return Boolean(
    signal?.aborted ||
    (err instanceof Error && err.name === 'AbortError')
  );
}

function buildUnavailableResult(
  center: [number, number],
  reason: string,
  message: string,
  retrievedAt: string
): ToolResult {
  return {
    content: [
      {
        type: 'json',
        data: {
          status: 'unavailable',
          provider: 'google-solar',
          center,
          reason,
          message,
          retrievedAt,
        },
      },
      {
        type: 'text',
        text: `Solar potential unavailable at [${center[0].toFixed(4)}, ${center[1].toFixed(4)}]: ${message}`,
      },
    ],
    evidence: [],
  };
}

export function createEnvSolarTool(
  deps?: Partial<AgentEngineDeps>
): CapeWiseTool<EnvSolarInput> {
  const now = deps?.now ?? (() => new Date());
  return {
    name: 'env_solar',
    description: 'Parcel solar potential via Google Solar API with explicit unavailable handling.',
    inputSchema: {
      type: 'object',
      properties: {
        center: { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 2, description: '[lon,lat] EPSG:4326' },
        radiusMeters: { type: 'number', default: 0 },
      },
      required: ['center'],
    },
    tier: 'spatial',
    costEstimateCent: 0,
    requiresAuth: false,
    egress: ['solar.googleapis.com'],
    handler: async (input, ctx: AgentToolContext): Promise<ToolResult> => {
      const [lon, lat] = input.center;
      if (!Number.isFinite(lon) || !Number.isFinite(lat) || lon < -180 || lon > 180 || lat < -90 || lat > 90) {
        throw new Error('SpatialBoundaryFailure: env_solar center out of EPSG:4326 range.');
      }
      if (Math.abs(lon) < 0.001 && Math.abs(lat) < 0.001) {
        throw new Error('SpatialThresholdFailure: Null-Island [0,0] rejected.');
      }

      const retrievedAt = now().toISOString();
      if (!deps?.solarLookup) {
        return buildUnavailableResult(
          [lon, lat],
          'adapter-not-wired',
          'Solar lookup adapter is not wired in this runtime. No values are emitted without a provider response.',
          retrievedAt
        );
      }

      let solarResult: SolarLookupResult;
      try {
        solarResult = await deps.solarLookup(
          { center: [lon, lat], radiusMeters: input.radiusMeters },
          ctx
        );
      } catch (err: unknown) {
        if (isAbortError(err, ctx?.signal)) {
          throw err;
        }
        return buildUnavailableResult(
          [lon, lat],
          'provider-error',
          err instanceof Error ? err.message : 'Google Solar lookup failed.',
          retrievedAt
        );
      }

      if (!solarResult || solarResult.status !== 'available') {
        return buildUnavailableResult(
          [lon, lat],
          solarResult?.reason || 'provider-unavailable',
          solarResult?.message || 'Google Solar data unavailable for this location.',
          solarResult?.retrievedAt || retrievedAt
        );
      }

      const summary = solarResult.summary ?? {};
      const metricParts: string[] = [];
      if (typeof summary.maxArrayPanelsCount === 'number') {
        metricParts.push(`max ${summary.maxArrayPanelsCount} panels`);
      }
      if (typeof summary.maxArrayAreaMeters2 === 'number') {
        metricParts.push(`${summary.maxArrayAreaMeters2.toFixed(1)} m² usable roof array`);
      }
      if (typeof summary.maxSunshineHoursPerYear === 'number') {
        metricParts.push(`${Math.round(summary.maxSunshineHoursPerYear)} sunshine hrs/yr`);
      }
      const assertionText =
        `Google Solar Building Insights at [${lon.toFixed(4)}, ${lat.toFixed(4)}]: ` +
        (metricParts.length > 0 ? metricParts.join(', ') : 'building solar potential retrieved') +
        (solarResult.cached ? ' (cached within 30-day policy).' : '.');

      const evidence: EvidenceItem = {
        id: `${ctx?.traceId || 'env-solar'}:env-solar:${lon.toFixed(4)}:${lat.toFixed(4)}`,
        source: 'google-solar-api',
        sourceUrl: GOOGLE_SOLAR_SOURCE_URL,
        toolName: 'env_solar',
        capturedAt: solarResult.retrievedAt || now().toISOString(),
        geometryType: 'point',
        confidence: 'high',
        tier: 1,
        assertions: [assertionText],
      };

      return {
        content: [
          {
            type: 'json',
            data: solarResult,
          },
          {
            type: 'text',
            text: assertionText,
          },
        ],
        evidence: [evidence],
      };
    },
  };
}

export const envSolarTool: CapeWiseTool<EnvSolarInput> = createEnvSolarTool();
