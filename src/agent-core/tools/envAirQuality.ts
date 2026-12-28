/**
 * ============================================================
 * FILE: src/agent-core/tools/envAirQuality.ts
 * PURPOSE:
 *   Agent tool for parcel air quality: Open-Meteo current
 *   (modelled) plus OpenAQ measured (nearby stations) plus CoCT PM10
 *   historical context note. Enforces EPSG:4326 and Null-Island
 *   rejection, and returns status 'not-executed' with empty evidence
 *   because no live lookup is performed in agent-core.
 *
 * RESPONSIBILITIES:
 *   - Validate centroid + range guards
 *   - Name the runtime endpoint (GET /api/context/air-quality) the caller must use
 *   - Emit an empty evidence list rather than claiming a tier without a fetch
 *
 * ARCHITECTURE ROLE:
 *   Registered as env_airquality in tools/registry for Phase 3
 *   environmental queries under MAX_STEPS 8.
 *
 * KEY ELEMENTS:
 *   - EnvAirQualityInput, envAirQualityTool
 *
 * DEPENDENCIES:
 *   - ../types only
 *
 * DATA FLOW:
 *   Input:
 *     center [lon,lat]
 *   Output:
 *     ToolResult with explicit not-executed status, endpoint hint, and evidence: []
 *
 * CHANGE NOTES:
 *   - 2026-09-13: env_airquality now dual-source — Open-Meteo current
 *     (modelled) + OpenAQ measured; the runtime route returns a
 *     `measured` field alongside `current` + `historicalStations`.
 *   - 2026-12-28: Removed zero-fetch Tier-1 evidence emission; now returns
 *     status 'not-executed' and evidence: [] matching env_solar.
 *   - CoCT PM10 monthly aggregates are historical context only
 *
 * AI AGENT NOTES:
 *   - Never interpolate station values; unavailable stays explicit
 *   - Emit evidence only from a provider response actually received.
 * ============================================================
 */
import type { AgentToolContext, CapeWiseTool, ToolResult } from '../types';

export interface EnvAirQualityInput {
  center: [number, number];
}

export const envAirQualityTool: CapeWiseTool<EnvAirQualityInput> = {
  name: 'env_airquality',
  description: 'Parcel air quality via Open-Meteo modelled plus OpenAQ measured, with CoCT historical context.',
  inputSchema: {
    type: 'object',
    properties: {
      center: { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 2, description: '[lon,lat] EPSG:4326' },
    },
    required: ['center'],
  },
  tier: 'spatial',
  costEstimateCent: 0,
  requiresAuth: false,
  egress: ['air-quality-api.open-meteo.com', 'api.openaq.org'],
  handler: async (input, _ctx: AgentToolContext): Promise<ToolResult> => {
    const [lon, lat] = input.center;
    if (!Number.isFinite(lon) || !Number.isFinite(lat) || lon < -180 || lon > 180 || lat < -90 || lat > 90) {
      throw new Error('SpatialBoundaryFailure: env_airquality center out of range.');
    }
    if (Math.abs(lon) < 0.001 && Math.abs(lat) < 0.001) {
      throw new Error('SpatialThresholdFailure: Null-Island rejected.');
    }
    return {
      content: [{
        type: 'json',
        data: {
          center: [lon, lat],
          status: 'not-executed',
          endpoint: '/api/context/air-quality',
          note: 'No air quality lookup is performed in agent-core; resolve via GET /api/context/air-quality. No evidence is emitted until a provider response is obtained.',
        },
      }],
      evidence: [],
    };
  },
};
