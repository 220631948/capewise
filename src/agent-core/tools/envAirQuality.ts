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
import type {
  AgentEngineDeps,
  AgentToolContext,
  CapeWiseTool,
  EvidenceItem,
  ToolResult,
} from '../types';

export interface EnvAirQualityInput {
  center: [number, number];
}

function makeUnavailableAirQualityResult(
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
          endpoint: '/api/context/air-quality',
          note,
        },
      },
      {
        type: 'text',
        text: `Air quality lookup at [${center[0]}, ${center[1]}] is unavailable (${reason}). ${note}`,
      },
    ],
    evidence: [],
  };
}

export function createEnvAirQualityTool(
  deps?: AgentEngineDeps
): CapeWiseTool<EnvAirQualityInput> {
  return {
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
    handler: async (input, ctx: AgentToolContext): Promise<ToolResult> => {
      const [lon, lat] = input.center;
      if (!Number.isFinite(lon) || !Number.isFinite(lat) || lon < -180 || lon > 180 || lat < -90 || lat > 90) {
        throw new Error('SpatialBoundaryFailure: env_airquality center out of range.');
      }
      if (Math.abs(lon) < 0.001 && Math.abs(lat) < 0.001) {
        throw new Error('SpatialThresholdFailure: Null-Island rejected.');
      }

      if (!deps?.airQualityLookup) {
        return makeUnavailableAirQualityResult(
          [lon, lat],
          'resolver-not-wired',
          'No live air-quality resolver is wired into agent-core; resolve via GET /api/context/air-quality. No evidence is emitted until a provider response is obtained.'
        );
      }

      let resolved;
      try {
        resolved = await deps.airQualityLookup({ center: [lon, lat] }, ctx);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return makeUnavailableAirQualityResult(
          [lon, lat],
          'upstream-error',
          `Live air quality lookup failed (${message}). No evidence is emitted.`
        );
      }

      const hasModelled = Boolean(resolved?.current);
      const hasMeasured = Boolean(resolved?.measured);
      if (!resolved || resolved.status !== 'available' || (!hasModelled && !hasMeasured)) {
        return makeUnavailableAirQualityResult(
          [lon, lat],
          resolved?.reason || 'provider-unavailable',
          resolved?.message || 'Air quality provider returned unavailable. No evidence is emitted.'
        );
      }

      const capturedAt = resolved.retrievedAt || (deps.now ? deps.now().toISOString() : new Date().toISOString());
      const assertions: string[] = [];
      if (hasMeasured && resolved.measured) {
        assertions.push(
          `Measured OpenAQ station ${resolved.measured.stationName || resolved.measured.stationId || 'nearby'} (${resolved.measured.distanceKm ?? 'n/a'} km away).`
        );
      }
      if (hasModelled && resolved.current) {
        const aqiPart = resolved.current.usAqi != null ? `US AQI ${resolved.current.usAqi}` : 'US AQI n/a';
        const pm25Part = resolved.current.pm25 != null ? `PM2.5 ${resolved.current.pm25} µg/m³` : 'PM2.5 n/a';
        const pm10Part = resolved.current.pm10 != null ? `PM10 ${resolved.current.pm10} µg/m³` : 'PM10 n/a';
        assertions.push(
          `Current modelled Open-Meteo CAMS reading: ${aqiPart}, ${pm25Part}, ${pm10Part}. CoCT PM10 is historical context only.`
        );
      }

      const evidence: EvidenceItem = {
        id: `${ctx.traceId}:env-aq-${lon.toFixed(4)}-${lat.toFixed(4)}`,
        source: hasMeasured ? 'open-aq-measured' : 'open-meteo-air-quality',
        sourceUrl: hasMeasured
          ? 'https://api.openaq.org/v3/locations'
          : 'https://air-quality-api.open-meteo.com/v1/air-quality',
        toolName: 'env_airquality',
        capturedAt,
        geometryType: 'point',
        confidence: hasMeasured ? 'high' : 'medium',
        tier: 1,
        assertions,
      };

      const summaryText = `Air quality at [${lon.toFixed(4)}, ${lat.toFixed(4)}]: ${assertions.join(' ')}`;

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

export const envAirQualityTool: CapeWiseTool<EnvAirQualityInput> = createEnvAirQualityTool();
