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
  ToolResult,
} from '../types';

export interface EnvSolarInput {
  center: [number, number];
  radiusMeters?: number;
}

function makeUnavailableSolarResult(
  center: [number, number],
  reason: string,
  note: string
): ToolResult {
  return {
    content: [
      {
        type: 'json',
        data: {
          center,
          status: 'unavailable',
          reason,
          endpoint: '/api/maps/solar',
          note,
        },
      },
      {
        type: 'text',
        text: `Solar potential at [${center[0]}, ${center[1]}] is unavailable (${reason}). ${note}`,
      },
    ],
    evidence: [],
  };
}

export function createEnvSolarTool(
  deps?: AgentEngineDeps
): CapeWiseTool<EnvSolarInput> {
  return {
    name: 'env_solar',
    description: 'Parcel solar potential via Google Solar proxy with explicit unavailable handling.',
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

      if (!deps?.solarLookup) {
        return {
          content: [
            {
              type: 'json',
              data: {
                center: [lon, lat],
                radiusMeters: input.radiusMeters ?? 50,
                status: 'not-executed',
                reason: 'resolver-not-wired',
                endpoint: '/api/maps/solar',
                note: 'No solar resolver is wired into agent-core; resolve via POST /api/maps/solar. No evidence is emitted until a provider response is obtained.',
              },
            },
            {
              type: 'text',
              text: `Solar building-insights lookup for [${lon}, ${lat}] was not executed (resolver-not-wired). Resolve via POST /api/maps/solar.`,
            },
          ],
          evidence: [],
        };
      }

      let resolved;
      try {
        resolved = await deps.solarLookup(
          { center: [lon, lat], radiusMeters: input.radiusMeters },
          ctx
        );
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return makeUnavailableSolarResult(
          [lon, lat],
          'upstream-error',
          `Live solar lookup failed (${message}). No values are invented when provider data is unavailable.`
        );
      }

      if (!resolved || resolved.status !== 'available') {
        return makeUnavailableSolarResult(
          [lon, lat],
          resolved?.reason || 'provider-unavailable',
          resolved?.message || 'Google Solar provider is unavailable. No values are invented when provider data is unavailable.'
        );
      }

      const sp = resolved.solarPotential ?? (resolved.payload?.solarPotential as Record<string, unknown> | undefined);
      const maxPanels = sp?.maxArrayPanelsCount;
      const maxArea = sp?.maxArrayAreaMeters2;
      const maxSunshine = sp?.maxSunshineHoursPerYear;

      const assertionParts: string[] = ['Live Google Solar building insights retrieved.'];
      if (typeof maxPanels === 'number') assertionParts.push(`Max panels: ${maxPanels}.`);
      if (typeof maxArea === 'number') assertionParts.push(`Max array area: ${maxArea.toFixed(1)} m².`);
      if (typeof maxSunshine === 'number') assertionParts.push(`Max sunshine: ${Math.round(maxSunshine)} hrs/yr.`);

      const capturedAt = resolved.retrievedAt || (deps.now ? deps.now().toISOString() : new Date().toISOString());
      const evidence: EvidenceItem = {
        id: `${ctx.traceId}:env-solar-${lon.toFixed(4)}-${lat.toFixed(4)}`,
        source: resolved.provider || 'google-solar-api',
        sourceUrl: 'https://solar.googleapis.com/v1/buildingInsights:findClosest',
        toolName: 'env_solar',
        capturedAt,
        geometryType: 'point',
        confidence: 'high',
        tier: 1,
        assertions: [assertionParts.join(' ')],
      };

      const summaryText = `Solar potential at [${lon.toFixed(4)}, ${lat.toFixed(4)}]: ${assertionParts.join(' ')}`;

      return {
        content: [
          { type: 'json', data: resolved },
          { type: 'text', text: summaryText },
        ],
        evidence: [evidence],
      };
    },
  };
}

export const envSolarTool: CapeWiseTool<EnvSolarInput> = createEnvSolarTool();
