/**
 * ============================================================
 * FILE: src/agent-core/tools/envAirQuality.ts
 * PURPOSE:
 *   Agent tool for parcel air quality: Open-Meteo current
 *   (modelled) plus OpenAQ measured (nearby stations) plus CoCT PM10
 *   historical context note. Enforces EPSG:4326, Null-Island
 *   rejection, Tier-1 evidence.
 *
 * RESPONSIBILITIES:
 *   - Validate centroid + range guards
 *   - Emit Tier-1 evidence with current vs historical framing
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
 *     ToolResult pointing to GET /api/context/air-quality + evidence
 *
 * CHANGE NOTES:
 *   - 2026-09-13: env_airquality now dual-source — Open-Meteo current
 *     (modelled) + OpenAQ measured; the runtime route returns a
 *     `measured` field alongside `current` + `historicalStations`.
 *   - CoCT PM10 monthly aggregates are historical context only
 *
 * AI AGENT NOTES:
 *   - Never interpolate station values; unavailable stays explicit
 *   - `measured` (OpenAQ) is set only when a station is within threshold;
 *     evidence badge flips modelled vs measured accordingly.
 * ============================================================
 */
import type { AgentToolContext, CapeWiseTool, ToolResult } from '../types';
import { isOpenMeteoNonCommercialEnabled } from '../../config/complianceFlags';

export interface EnvAirQualityInput {
  center: [number, number];
}

export const envAirQualityTool: CapeWiseTool<EnvAirQualityInput> = {
  name: 'env_airquality',
  description: 'Parcel air quality via Open-Meteo modelled (when enabled) plus OpenAQ measured, with CoCT historical context.',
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
  get egress(): string[] {
    return isOpenMeteoNonCommercialEnabled()
      ? ['air-quality-api.open-meteo.com', 'api.openaq.org']
      : ['api.openaq.org'];
  },
  handler: async (input, _ctx: AgentToolContext): Promise<ToolResult> => {
    const [lon, lat] = input.center;
    if (!Number.isFinite(lon) || !Number.isFinite(lat) || lon < -180 || lon > 180 || lat < -90 || lat > 90) {
      throw new Error('SpatialBoundaryFailure: env_airquality center out of range.');
    }
    if (Math.abs(lon) < 0.001 && Math.abs(lat) < 0.001) {
      throw new Error('SpatialThresholdFailure: Null-Island rejected.');
    }
    const openMeteoEnabled = isOpenMeteoNonCommercialEnabled();
    return {
      content: [{ type: 'json', data: { center: [lon, lat], note: 'Resolve via GET /api/context/air-quality at runtime.' } }],
      evidence: [{
        id: `env-aq-${lon.toFixed(4)}-${lat.toFixed(4)}`,
        source: openMeteoEnabled ? 'open-meteo-air-quality' : 'open-aq-measured',
        sourceUrl: openMeteoEnabled
          ? 'https://open-meteo.com/en/docs/air-quality-api'
          : 'https://api.openaq.org',
        toolName: 'env_airquality',
        capturedAt: new Date().toISOString(),
        geometryType: 'point',
        confidence: 'medium',
        tier: 1,
        assertions: [
          openMeteoEnabled
            ? 'Current modelled AQI via Open-Meteo; CoCT PM10 is historical context only.'
            : 'OpenAQ measured AQI when OPENAQ_API_KEY is configured; Open-Meteo non-commercial API is disabled.',
        ],
      }],
    };
  },
};
