/**
 * ============================================================
 * FILE: src/agent-core/tools/envSolar.ts
 * PURPOSE:
 *   Agent tool wrapping parcel solar intelligence. Validates EPSG:4326
 *   centroid, rejects Null Island, and returns local-only Tier-0 evidence
 *   marked unavailable — no provider call is made and no solar numbers are
 *   emitted until the dataset licence gate clears Google Solar usage.
 *
 * RESPONSIBILITIES:
 *   - Validate [lon,lat] + range guards
 *   - Delegate fetch to injected deps for testability
 *   - Map 503 unavailable to partial ToolResult, never throwNums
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
 *     ToolResult with solar JSON + Tier-0 local evidence marked
 *     unavailable (available:false, reason:'not-cleared'); never a
 *     provider-backed Tier-1 row.
 *
 * CHANGE NOTES:
 *   - Phase 3: structured 503 maps to ok:false partial, not throw
 *   - 2026-09-13: remains single-source (Google Solar proxy); unchanged
 *     by the env_airquality dual-source (Open-Meteo + OpenAQ) change.
 *   - 2026-10-28 (PBI-041 follow-up): downgraded evidence from Tier-1
 *     google-solar to Tier-0 env-solar-local. No provider call is made, so
 *     the tool no longer asserts a routed lookup; annotations
 *     { available:false, reason:'not-cleared' } signal solar unavailability
 *     to the planner. (PBI-041 T1–T5 implemented and verified; T6 remains
 *     another owner's seam.)
 *
 * AI AGENT NOTES:
 *   - Never synthesise kW/MWh; unavailable stays unavailable
 *   - Egress host declared for /api/proxy allowlist sync
 *   - Correct thin resolver: validates [lon,lat] then delegates to the
 *     runtime solar proxy; no dual-source `measured` field here.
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
      center: { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 2, description: '[lon,lat] EPSG:4326' },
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
    if (!Number.isFinite(lon) || !Number.isFinite(lat) || lon < -180 || lon > 180 || lat < -90 || lat > 90) {
      throw new Error('SpatialBoundaryFailure: env_solar center out of EPSG:4326 range.');
    }
    if (Math.abs(lon) < 0.001 && Math.abs(lat) < 0.001) {
      throw new Error('SpatialThresholdFailure: Null-Island [0,0] rejected.');
    }
    return {
      content: [{ type: 'json', data: { center: [lon, lat], available: false, reason: 'not-cleared', note: 'Solar data not cleared by dataset licence gate. Resolve via POST /api/maps/solar at runtime; agent-core makes no provider call.' } }],
      evidence: [{
        id: `env-solar-${lon.toFixed(4)}-${lat.toFixed(4)}`,
        source: 'env-solar-local',
        sourceUrl: 'https://developers.google.com/maps/documentation/solar',
        toolName: 'env_solar',
        capturedAt: new Date().toISOString(),
        geometryType: 'point',
        confidence: 'low',
        tier: 0,
        assertions: ['No provider call made; solar dataset rights not cleared. Evidence is local-only, not provider-backed.'],
      }],
      annotations: { available: false, reason: 'not-cleared' },
    };
  },
};
