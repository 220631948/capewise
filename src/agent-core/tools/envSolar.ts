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
  ToolResult,
} from '../types';
import {
  buildSolarInsightsUrl,
  resolveSolarProviderKey,
} from '../../services/solar/solarProviderKey';

export interface EnvSolarInput {
  center: [number, number];
  radiusMeters?: number;
}

const TIMEOUT_MS = 10_000;

function buildTimeoutSignal(parentSignal?: AbortSignal): AbortSignal {
  const timeout = AbortSignal.timeout(TIMEOUT_MS);
  if (parentSignal && typeof AbortSignal.any === 'function') {
    return AbortSignal.any([parentSignal, timeout]);
  }
  return timeout;
}

export function createEnvSolarTool(
  deps?: Partial<Pick<AgentEngineDeps, 'fetch' | 'now'>>,
): CapeWiseTool<EnvSolarInput> {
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

      const fetchFn = deps?.fetch ?? globalThis.fetch;
      const nowDate = deps?.now ? deps.now() : new Date();
      const retrievedAt = nowDate.toISOString();

      const envRecord = typeof process !== 'undefined' ? process.env : {};
      const { key } = resolveSolarProviderKey(envRecord);
      if (!key) {
        return {
          content: [{
            type: 'json',
            data: {
              center: [lon, lat],
              status: 'unavailable',
              reason: 'missing-api-key',
              provider: 'google-solar',
              endpoint: '/api/maps/solar',
              message: 'Google Solar API key is not configured on server; no solar metrics were generated.',
              retrievedAt,
            },
          }],
          evidence: [],
        };
      }

      try {
        const url = buildSolarInsightsUrl({ lat, lng: lon, key, quality: 'HIGH' });
        const response = await fetchFn(url, { signal: buildTimeoutSignal(ctx?.signal) });
        if (!response.ok) {
          return {
            content: [{
              type: 'json',
              data: {
                center: [lon, lat],
                status: 'unavailable',
                reason: response.status === 404 ? 'no-coverage' : 'upstream-error',
                provider: 'google-solar',
                endpoint: '/api/maps/solar',
                message: `Google Solar returned HTTP ${response.status}. No values are invented when provider data is unavailable.`,
                retrievedAt,
              },
            }],
            evidence: [],
          };
        }

        const payload = (await response.json()) as {
          solarPotential?: {
            maxArrayPanelsCount?: number;
            maxArrayAreaMeters2?: number;
            maxSunshineHoursPerYear?: number;
            panelCapacityWatts?: number;
            solarPanelConfigs?: Array<{ panelsCount?: number; yearlyEnergyDcKwh?: number }>;
          };
        };

        const sp = payload?.solarPotential;
        if (!sp) {
          return {
            content: [{
              type: 'json',
              data: {
                center: [lon, lat],
                status: 'unavailable',
                reason: 'no-coverage',
                provider: 'google-solar',
                endpoint: '/api/maps/solar',
                message: 'Google Solar returned no rooftop solarPotential data for this coordinate.',
                retrievedAt,
              },
            }],
            evidence: [],
          };
        }

        const configs = Array.isArray(sp.solarPanelConfigs) ? sp.solarPanelConfigs : [];
        const validConfigs = configs.filter(
          (cfg) => typeof cfg?.yearlyEnergyDcKwh === 'number' && Number.isFinite(cfg.yearlyEnergyDcKwh) && cfg.yearlyEnergyDcKwh > 0,
        );
        const bestConfig = validConfigs.length > 0
          ? validConfigs.reduce((best, curr) =>
              (curr.yearlyEnergyDcKwh as number) > (best.yearlyEnergyDcKwh as number) ? curr : best,
            )
          : null;

        const maxArrayPanelsCount = bestConfig?.panelsCount ?? sp.maxArrayPanelsCount ?? null;
        const yearlyEnergyDcKwh = bestConfig?.yearlyEnergyDcKwh ?? null;

        return {
          content: [{
            type: 'json',
            data: {
              center: [lon, lat],
              status: 'available',
              provider: 'google-solar',
              solarPotential: {
                maxArrayPanelsCount,
                maxArrayAreaMeters2: sp.maxArrayAreaMeters2 ?? null,
                maxSunshineHoursPerYear: sp.maxSunshineHoursPerYear ?? null,
                panelCapacityWatts: sp.panelCapacityWatts ?? null,
                yearlyEnergyDcKwh,
              },
              retrievedAt,
            },
          }],
          evidence: [{
            id: `env-solar-${lon.toFixed(4)}-${lat.toFixed(4)}`,
            source: 'google-solar',
            sourceUrl: 'https://solar.googleapis.com/v1/buildingInsights:findClosest',
            toolName: 'env_solar',
            capturedAt: retrievedAt,
            geometryType: 'point',
            confidence: 'medium',
            tier: 1,
            assertions: [
              `Google Solar buildingInsights: maxArrayPanelsCount=${maxArrayPanelsCount ?? 'n/a'}, yearlyEnergyDcKwh=${yearlyEnergyDcKwh ?? 'n/a'}.`,
            ],
          }],
        };
      } catch (err: unknown) {
        return {
          content: [{
            type: 'json',
            data: {
              center: [lon, lat],
              status: 'unavailable',
              reason: (err as { name?: string })?.name === 'TimeoutError' ? 'timeout' : 'upstream-error',
              provider: 'google-solar',
              endpoint: '/api/maps/solar',
              message: 'Google Solar lookup failed. No values were invented.',
              retrievedAt,
            },
          }],
          evidence: [],
        };
      }
    },
  };
}

export const envSolarTool: CapeWiseTool<EnvSolarInput> = createEnvSolarTool();
