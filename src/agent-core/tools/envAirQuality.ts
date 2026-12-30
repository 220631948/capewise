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
  AirQualityLookupResult,
  CapeWiseTool,
  EvidenceItem,
  ToolResult,
} from '../types';
import { buildCombinedSignal, readBoundedJson } from './boundedFetch';

export interface EnvAirQualityInput {
  center: [number, number];
}

const OPEN_METEO_TIMEOUT_MS = 8_000;
const OPEN_METEO_SOURCE_URL = 'https://open-meteo.com/en/docs/air-quality-api';
const OPENAQ_SOURCE_URL = 'https://api.openaq.org/v3/locations';

function isAbortError(err: unknown, signal?: AbortSignal): boolean {
  return Boolean(
    signal?.aborted ||
    (err instanceof Error && err.name === 'AbortError')
  );
}

interface OpenMeteoAirQualityResponse {
  current?: {
    time?: string;
    us_aqi?: number | null;
    pm2_5?: number | null;
    pm10?: number | null;
    nitrogen_dioxide?: number | null;
    ozone?: number | null;
    sulphur_dioxide?: number | null;
    carbon_monoxide?: number | null;
  };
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
          center,
          current: null,
          measured: null,
          reason,
          message,
          retrievedAt,
        },
      },
      {
        type: 'text',
        text: `Air quality data unavailable at [${center[0].toFixed(4)}, ${center[1].toFixed(4)}]: ${message}`,
      },
    ],
    evidence: [],
  };
}

async function fetchDirectOpenMeteo(
  lon: number,
  lat: number,
  fetcher: typeof fetch,
  now: () => Date,
  signal?: AbortSignal
): Promise<AirQualityLookupResult> {
  const url =
    `https://air-quality-api.open-meteo.com/v1/air-quality` +
    `?latitude=${lat.toFixed(4)}&longitude=${lon.toFixed(4)}` +
    `&current=us_aqi,pm2_5,pm10,nitrogen_dioxide,ozone,sulphur_dioxide,carbon_monoxide` +
    `&timezone=Africa%2FJohannesburg`;

  const response = await fetcher(url, {
    signal: buildCombinedSignal(OPEN_METEO_TIMEOUT_MS, signal),
  });
  const retrievedAt = now().toISOString();

  if (!response.ok) {
    return {
      status: 'unavailable',
      center: [lon, lat],
      current: null,
      measured: null,
      reason: `open-meteo-http-${response.status}`,
      message: `Open-Meteo air-quality returned HTTP ${response.status}.`,
      retrievedAt,
    };
  }

  const payload = await readBoundedJson<OpenMeteoAirQualityResponse>(response, {
    label: 'Open-Meteo air-quality response',
  });
  const current = payload?.current;
  if (!current || typeof current !== 'object') {
    return {
      status: 'unavailable',
      center: [lon, lat],
      current: null,
      measured: null,
      reason: 'empty-response',
      message: 'Open-Meteo air-quality response contained no current readings.',
      retrievedAt,
    };
  }

  const pollutants = [
    ['pm2_5', current.pm2_5],
    ['pm10', current.pm10],
    ['nitrogen_dioxide', current.nitrogen_dioxide],
    ['ozone', current.ozone],
    ['sulphur_dioxide', current.sulphur_dioxide],
    ['carbon_monoxide', current.carbon_monoxide],
  ] as const;

  const dominant =
    pollutants
      .map(([k, v]) => ({ k, v: Number(v) }))
      .filter((entry) => Number.isFinite(entry.v))
      .sort((a, b) => b.v - a.v)[0]?.k ?? null;

  return {
    status: 'available',
    center: [lon, lat],
    current: {
      timestamp: current.time ?? retrievedAt,
      usAqi: typeof current.us_aqi === 'number' && Number.isFinite(current.us_aqi) ? current.us_aqi : null,
      pm25: typeof current.pm2_5 === 'number' && Number.isFinite(current.pm2_5) ? current.pm2_5 : null,
      pm10: typeof current.pm10 === 'number' && Number.isFinite(current.pm10) ? current.pm10 : null,
      no2: typeof current.nitrogen_dioxide === 'number' && Number.isFinite(current.nitrogen_dioxide) ? current.nitrogen_dioxide : null,
      o3: typeof current.ozone === 'number' && Number.isFinite(current.ozone) ? current.ozone : null,
      so2: typeof current.sulphur_dioxide === 'number' && Number.isFinite(current.sulphur_dioxide) ? current.sulphur_dioxide : null,
      co: typeof current.carbon_monoxide === 'number' && Number.isFinite(current.carbon_monoxide) ? current.carbon_monoxide : null,
      dominantPollutant: dominant,
      role: 'current',
      attribution: 'Open-Meteo air-quality (modelled, CAMS). Not a CoCT station reading.',
    },
    measured: null,
    historicalNote:
      'CoCT PM10 station feed (2022-2024 monthly aggregates) is historical context only; Open-Meteo above is current modelled (CAMS).',
    evidenceBadge: {
      tier: 1,
      label: 'open-data',
      source: 'open-meteo-air-quality',
    },
    retrievedAt,
    warnings: [],
  };
}

export function createEnvAirQualityTool(
  deps?: Partial<AgentEngineDeps>
): CapeWiseTool<EnvAirQualityInput> {
  const now = deps?.now ?? (() => new Date());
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

      const retrievedAt = now().toISOString();
      let aqResult: AirQualityLookupResult;

      try {
        if (deps?.airQualityLookup) {
          aqResult = await deps.airQualityLookup({ center: [lon, lat] }, ctx);
        } else if (deps?.fetch) {
          aqResult = await fetchDirectOpenMeteo(lon, lat, deps.fetch, now, ctx?.signal);
        } else {
          return buildUnavailableResult(
            [lon, lat],
            'adapter-not-wired',
            'Neither airQualityLookup nor fetch is wired in this runtime.',
            retrievedAt
          );
        }
      } catch (err: unknown) {
        if (isAbortError(err, ctx?.signal)) {
          throw err;
        }
        return buildUnavailableResult(
          [lon, lat],
          'provider-error',
          err instanceof Error ? err.message : 'Air quality lookup failed.',
          retrievedAt
        );
      }

      if (
        !aqResult ||
        aqResult.status !== 'available' ||
        (!aqResult.current && !aqResult.measured)
      ) {
        return buildUnavailableResult(
          [lon, lat],
          aqResult?.reason || 'provider-unavailable',
          aqResult?.message || 'Air quality upstream returned no live readings.',
          aqResult?.retrievedAt || retrievedAt
        );
      }

      const hasMeasured = aqResult.measured !== null && aqResult.measured !== undefined;
      const source = hasMeasured ? 'open-aq-measured' : 'open-meteo-air-quality';
      const sourceUrl = hasMeasured ? OPENAQ_SOURCE_URL : OPEN_METEO_SOURCE_URL;
      const assertions: string[] = [];

      if (aqResult.current) {
        const parts: string[] = [];
        if (aqResult.current.usAqi !== null) parts.push(`US AQI ${aqResult.current.usAqi}`);
        if (aqResult.current.pm25 !== null) parts.push(`PM2.5 ${aqResult.current.pm25} µg/m³`);
        if (aqResult.current.pm10 !== null) parts.push(`PM10 ${aqResult.current.pm10} µg/m³`);
        if (aqResult.current.dominantPollutant) {
          parts.push(`dominant pollutant ${aqResult.current.dominantPollutant}`);
        }
        assertions.push(
          `Open-Meteo modelled (CAMS) reading at [${lon.toFixed(4)}, ${lat.toFixed(4)}]: ${parts.join(', ') || 'current reading captured'}.`
        );
      }
      if (hasMeasured) {
        assertions.push('Nearby OpenAQ measured station reading included.');
      }

      const evidence: EvidenceItem = {
        id: `${ctx?.traceId || 'env-aq'}:env-airquality:${lon.toFixed(4)}:${lat.toFixed(4)}`,
        source,
        sourceUrl,
        toolName: 'env_airquality',
        capturedAt: aqResult.retrievedAt || now().toISOString(),
        geometryType: 'point',
        confidence: hasMeasured ? 'high' : 'medium',
        tier: 1,
        assertions,
      };

      const summaryText = assertions.join(' ');

      return {
        content: [
          {
            type: 'json',
            data: aqResult,
          },
          {
            type: 'text',
            text: summaryText,
          },
        ],
        evidence: [evidence],
      };
    },
  };
}

export const envAirQualityTool: CapeWiseTool<EnvAirQualityInput> = createEnvAirQualityTool();
