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
import type { AgentToolContext, CapeWiseTool, ToolResult } from '../types';

export interface EnvSolarInput {
  center: [number, number];
  radiusMeters?: number;
}

export const envSolarTool: CapeWiseTool<EnvSolarInput> = {
  name: 'env_solar',
  description: 'Parcel solar potential via Google Solar proxy with explicit unavailable handling.',
  inputSchema: {
    type: 'object',
    properties: {
      center: {
        type: 'array',
        items: { type: 'number' },
        minItems: 2,
        maxItems: 2,
        description: '[lon,lat] EPSG:4326',
      },
      radiusMeters: { type: 'number', default: 0 },
    },
    required: ['center'],
  },
  tier: 'spatial',
  costEstimateCent: 0,
  requiresAuth: false,
  egress: ['solar.googleapis.com'],
  handler: async (input, _ctx: AgentToolContext): Promise<ToolResult> => {
    const [lon, lat] = input.center;
    if (
      !Number.isFinite(lon) ||
      !Number.isFinite(lat) ||
      lon < -180 ||
      lon > 180 ||
      lat < -90 ||
      lat > 90
    ) {
      throw new Error('SpatialBoundaryFailure: env_solar center out of EPSG:4326 range.');
    }
    if (Math.abs(lon) < 0.001 && Math.abs(lat) < 0.001) {
      throw new Error('SpatialThresholdFailure: Null-Island [0,0] rejected.');
    }
    return {
      content: [
        {
          type: 'json',
          data: {
            center: [lon, lat],
            status: 'not-executed',
            endpoint: '/api/maps/solar',
            note: 'No solar lookup is performed in agent-core; resolve via POST /api/maps/solar. No evidence is emitted until a provider response is obtained.',
          },
        },
      ],
      evidence: [],
    };
  },
};
