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

const TIMEOUT_MS = 10_000;

const WHO_2021_THRESHOLDS_UG_M3 = {
  pm2_5: 15,
  pm10: 45,
  nitrogen_dioxide: 25,
  ozone: 100,
  sulphur_dioxide: 40,
  carbon_monoxide: 4000,
} as const;

const OPENAQ_PARAM_ALIASES: Record<string, string> = {
  pm25: 'pm25',
  pm2_5: 'pm25',
  'pm2.5': 'pm25',
  pm10: 'pm10',
  no2: 'no2',
  o3: 'o3',
  so2: 'so2',
  co: 'co',
  bc: 'bc',
};

function computeDominant(current: Record<string, unknown>): string | null {
  const entries = (Object.keys(WHO_2021_THRESHOLDS_UG_M3) as Array<keyof typeof WHO_2021_THRESHOLDS_UG_M3>)
    .map((k) => {
      const raw = current[k];
      if (raw === null || raw === undefined || raw === '') return null;
      const v = Number(raw);
      if (!Number.isFinite(v) || v < 0) return null;
      return { k, ratio: v / WHO_2021_THRESHOLDS_UG_M3[k] };
    })
    .filter((entry): entry is { k: keyof typeof WHO_2021_THRESHOLDS_UG_M3; ratio: number } => entry !== null)
    .sort((a, b) => b.ratio - a.ratio);

  return entries[0]?.k ?? null;
}

function buildTimeoutSignal(parentSignal?: AbortSignal): AbortSignal {
  const timeout = AbortSignal.timeout(TIMEOUT_MS);
  if (parentSignal && typeof AbortSignal.any === 'function') {
    return AbortSignal.any([parentSignal, timeout]);
  }
  return timeout;
}

export function createEnvAirQualityTool(
  deps?: Partial<Pick<AgentEngineDeps, 'fetch' | 'now'>>,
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

      const fetchFn = deps?.fetch ?? globalThis.fetch;
      const nowDate = deps?.now ? deps.now() : new Date();
      const retrievedAt = nowDate.toISOString();

      let modelled: Record<string, unknown> | null = null;
      let openMeteoError: string | null = null;

      try {
        const url = `https://air-quality-api.open-meteo.com/v1/air-quality?latitude=${lat.toFixed(4)}&longitude=${lon.toFixed(4)}&current=us_aqi,pm2_5,pm10,nitrogen_dioxide,ozone,sulphur_dioxide,carbon_monoxide&timezone=Africa%2FJohannesburg`;
        const response = await fetchFn(url, { signal: buildTimeoutSignal(ctx?.signal) });
        if (response.ok) {
          const json = (await response.json()) as { current?: Record<string, unknown> };
          if (json?.current && typeof json.current === 'object') {
            const c = json.current;
            modelled = {
              timestamp: typeof c.time === 'string' ? c.time : retrievedAt,
              usAqi: typeof c.us_aqi === 'number' ? c.us_aqi : null,
              pm25: typeof c.pm2_5 === 'number' ? c.pm2_5 : null,
              pm10: typeof c.pm10 === 'number' ? c.pm10 : null,
              no2: typeof c.nitrogen_dioxide === 'number' ? c.nitrogen_dioxide : null,
              o3: typeof c.ozone === 'number' ? c.ozone : null,
              so2: typeof c.sulphur_dioxide === 'number' ? c.sulphur_dioxide : null,
              co: typeof c.carbon_monoxide === 'number' ? c.carbon_monoxide : null,
              dominantPollutant: computeDominant(c),
              attribution: 'Open-Meteo air-quality (modelled, CAMS). Not a CoCT station reading.',
            };
          } else {
            openMeteoError = 'Open-Meteo air-quality returned an empty payload.';
          }
        } else {
          openMeteoError = `Open-Meteo air-quality returned HTTP ${response.status}.`;
        }
      } catch (err: unknown) {
        openMeteoError = err instanceof Error ? err.message : 'Open-Meteo air-quality request failed.';
      }

      let measured: Record<string, unknown> | null = null;
      const openAqKey = typeof process !== 'undefined' ? process.env?.OPENAQ_API_KEY : undefined;
      if (openAqKey && openAqKey.trim() !== '') {
        try {
          const locUrl = `https://api.openaq.org/v3/locations?coordinates=${lat},${lon}&radius=10000&limit=1&sort=distance&order=asc`;
          const locRes = await fetchFn(locUrl, {
            headers: { 'X-API-Key': openAqKey },
            signal: buildTimeoutSignal(ctx?.signal),
          });
          if (locRes.ok) {
            const locData = (await locRes.json()) as { results?: Array<any> };
            const loc = locData?.results?.[0];
            if (loc?.id !== undefined && loc?.coordinates) {
              const sensorMetaById = new Map<number, { parameterName: string; units?: string }>();
              if (Array.isArray(loc.sensors)) {
                for (const sensor of loc.sensors) {
                  const sid = Number(sensor?.id);
                  const rawParam = typeof sensor?.parameter?.name === 'string'
                    ? sensor.parameter.name.trim().toLowerCase()
                    : '';
                  const normalized = OPENAQ_PARAM_ALIASES[rawParam];
                  if (Number.isFinite(sid) && normalized) {
                    sensorMetaById.set(sid, {
                      parameterName: normalized,
                      units: typeof sensor?.parameter?.units === 'string' ? sensor.parameter.units : undefined,
                    });
                  }
                }
              }

              const latestUrl = `https://api.openaq.org/v3/locations/${loc.id}/latest?parameters=pm25,pm10,no2,o3,so2,co,bc`;
              const latestRes = await fetchFn(latestUrl, {
                headers: { 'X-API-Key': openAqKey },
                signal: buildTimeoutSignal(ctx?.signal),
              });
              if (latestRes.ok) {
                const latestData = (await latestRes.json()) as { results?: Array<any> };
                const params: Record<string, number> = {};
                let latestMs = 0;
                for (const item of Array.isArray(latestData?.results) ? latestData.results : []) {
                  const sid = Number(item?.sensorsId ?? item?.sensorId);
                  const meta = Number.isFinite(sid) ? sensorMetaById.get(sid) : undefined;
                  const val = Number(item?.value);
                  if (meta && Number.isFinite(val)) {
                    params[meta.parameterName] = val;
                    const tsRaw = item?.datetime?.utc || (typeof item?.datetime === 'string' ? item.datetime : null);
                    const ts = tsRaw ? new Date(tsRaw).getTime() : 0;
                    if (Number.isFinite(ts) && ts > latestMs) latestMs = ts;
                  }
                }
                const fallbackRaw = loc?.datetimeLast?.utc || (typeof loc?.datetimeLast === 'string' ? loc.datetimeLast : null);
                const measTime = latestMs > 0 ? latestMs : (fallbackRaw ? new Date(fallbackRaw).getTime() : 0);
                const isFresh = Number.isFinite(measTime) && measTime > 0 && (nowDate.getTime() - measTime) <= 24 * 60 * 60 * 1000;
                const distanceKm = Math.sqrt(
                  Math.pow(loc.coordinates.latitude - lat, 2) + Math.pow(loc.coordinates.longitude - lon, 2),
                ) * 111;

                if (distanceKm <= 10 && isFresh && Object.keys(params).length > 0) {
                  measured = {
                    stationId: loc.id,
                    stationName: loc.name,
                    distanceKm: Number(distanceKm.toFixed(2)),
                    coordinates: [loc.coordinates.longitude, loc.coordinates.latitude],
                    measuredAt: new Date(measTime).toISOString(),
                    parameters: params,
                    attribution: 'OpenAQ measured station',
                  };
                }
              }
            }
          }
        } catch {
          // OpenAQ failure is non-fatal when Open-Meteo is available
        }
      }

      if (!modelled && !measured) {
        return {
          content: [{
            type: 'json',
            data: {
              status: 'unavailable',
              provider: 'open-meteo-air-quality',
              center: [lon, lat],
              reason: 'upstream-unavailable',
              message: openMeteoError ?? 'Air quality provider unavailable. No values were invented.',
              retrievedAt,
            },
          }],
          evidence: [],
        };
      }

      const evidence: EvidenceItem[] = [];
      if (modelled) {
        evidence.push({
          id: `env-aq-${lon.toFixed(4)}-${lat.toFixed(4)}`,
          source: 'open-meteo-air-quality',
          sourceUrl: 'https://open-meteo.com/en/docs/air-quality-api',
          toolName: 'env_airquality',
          capturedAt: retrievedAt,
          geometryType: 'point',
          confidence: 'medium',
          tier: 1,
          assertions: [
            `Open-Meteo modelled US AQI: ${modelled.usAqi ?? 'n/a'}, dominant pollutant: ${modelled.dominantPollutant ?? 'unknown'}.`,
          ],
        });
      }
      if (measured) {
        evidence.push({
          id: `env-aq-openaq-${String(measured.stationId)}`,
          source: 'open-aq-measured',
          sourceUrl: 'https://api.openaq.org/v3',
          toolName: 'env_airquality',
          capturedAt: retrievedAt,
          geometryType: 'point',
          confidence: 'high',
          tier: 1,
          assertions: [
            `OpenAQ v3 station ${String(measured.stationName)} (${String(measured.distanceKm)} km) measured at ${String(measured.measuredAt)}.`,
          ],
        });
      }

      return {
        content: [{
          type: 'json',
          data: {
            status: 'available',
            center: [lon, lat],
            current: modelled,
            measured,
            retrievedAt,
          },
        }],
        evidence,
      };
    },
  };
}

export const envAirQualityTool: CapeWiseTool<EnvAirQualityInput> = createEnvAirQualityTool();
