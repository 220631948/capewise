/**
 * ============================================================
 * FILE: src/agent-core/tools/accessibilityIsochrones.ts
 * PURPOSE:
 *   Agent-core tool for multimodal pedestrian and transit network walkshed
 *   isochrone calculation. Employs Tobler's Hiking Function for topographic
 *   slope decay, Cape Peninsula elevation modeling, and barrier clipping
 *   against water bodies and transport corridors.
 *
 * RESPONSIBILITIES:
 *   - Validate origin coordinates and interval horizons
 *   - Execute FifteenMinuteCityService.computeNetworkWalkshed
 *   - Return GeoJSON Polygon isochrone geometries, area in hectares,
 *     and amenity counts across intervals
 *   - Emit Tier-0/1 walkshed evidence item
 *
 * ARCHITECTURE ROLE:
 *   Registered in agent-core tool registry as 'accessibility_isochrones';
 *   utilized by copilot planner to answer accessibility, walkshed, and
 *   15-minute city queries.
 *
 * KEY ELEMENTS:
 *   - AccessibilityIsochronesInput interface
 *   - accessibilityIsochronesTool: CapeWiseTool implementation
 *
 * DEPENDENCIES:
 *   - @/services/planning/FifteenMinuteCityService
 *   - ../types (CapeWiseTool, ToolResult, AgentToolContext, EvidenceItem, LngLat)
 *
 * DATA FLOW:
 *   Input:
 *     origin: [lng, lat], optional intervalsMinutes: number[],
 *     optional speedKmH: number, optional slopeDecayEnabled: boolean
 *   Output:
 *     ToolResult with NetworkWalkshedResult JSON, summary text, and evidence
 *
 * CHANGE NOTES:
 *   - 2026-10-01: Created for CapeWise Urban Intelligence Expansion (Feature 1 & 2).
 *
 * AI AGENT NOTES:
 *   - Strictly enforce EPSG:4326 [longitude, latitude] coordinate ordering.
 * ============================================================
 */

import { FifteenMinuteCityService } from '@/services/planning/FifteenMinuteCityService';
import type {
  AgentToolContext,
  CapeWiseTool,
  EvidenceItem,
  LngLat,
  ToolResult,
} from '../types';

export interface AccessibilityIsochronesInput {
  origin: LngLat;
  intervalsMinutes?: number[];
  speedKmH?: number;
  slopeDecayEnabled?: boolean;
  avoidBarriers?: boolean;
}

export const accessibilityIsochronesTool: CapeWiseTool<AccessibilityIsochronesInput> = {
  name: 'accessibility_isochrones',
  description:
    'Compute multimodal network walkshed isochrones (5, 10, 15 min) with Tobler slope decay and amenity accessibility scoring.',
  inputSchema: {
    type: 'object',
    properties: {
      origin: {
        type: 'array',
        items: { type: 'number' },
        minItems: 2,
        maxItems: 2,
      },
      intervalsMinutes: {
        type: 'array',
        items: { type: 'number', minimum: 1, maximum: 60 },
      },
      speedKmH: { type: 'number', minimum: 1, maximum: 50 },
      slopeDecayEnabled: { type: 'boolean' },
      avoidBarriers: { type: 'boolean' },
    },
    required: ['origin'],
  },
  tier: 'spatial',
  costEstimateCent: 0,
  requiresAuth: true,
  egress: [],
  handler: async (input, ctx: AgentToolContext): Promise<ToolResult> => {
    const [lng, lat] = input.origin;
    if (lng === 0 && lat === 0) {
      throw new Error('Null-Island guardrail: refusing isochrone calculation at [0,0]');
    }
    if (!Number.isFinite(lng) || !Number.isFinite(lat) || lng < -180 || lng > 180 || lat < -90 || lat > 90) {
      throw new Error(`Coordinates out of valid WGS84 bounds: [${lng}, ${lat}]`);
    }

    const intervals = input.intervalsMinutes && input.intervalsMinutes.length > 0
      ? input.intervalsMinutes
      : [5, 10, 15];

    const result = await FifteenMinuteCityService.computeNetworkWalkshed({
      origin: [lng, lat],
      intervalsMinutes: intervals,
      speedKmH: input.speedKmH ?? 4.5,
      slopeDecayEnabled: input.slopeDecayEnabled ?? true,
      avoidBarriers: input.avoidBarriers ?? true,
    });

    const isochroneSummaries = result.isochrones
      .map(iso => `${iso.intervalMinutes} min (${iso.areaHectares} ha, ${Object.values(iso.amenityCounts).reduce((a, b) => a + b, 0)} amenities)`)
      .join(', ');

    const barrierText = result.barrierCorridorsEncountered.length > 0
      ? ` Encountered barriers: ${result.barrierCorridorsEncountered.join(', ')}.`
      : '';

    const annotations = (result.annotations ?? {}) as Record<string, unknown>;
    const isFallback = result.computationMethod === 'deterministic_network_fallback';
    const fallbackNotice = isFallback
      ? ` FALLBACK (${String(annotations.fallbackReason ?? 'network unavailable')}): straight-line approximation, NOT network-routed.`
      : ` (slope: ${String(annotations.slope ?? 'n/a')}, network nodes: ${String(annotations.networkNodes ?? 'n/a')})`;

    const summaryText =
      `Calculated walksheds around [${lng.toFixed(4)}, ${lat.toFixed(4)}] via ${result.computationMethod}: ` +
      `${isochroneSummaries}.${barrierText}${fallbackNotice}`;

    const evidence: EvidenceItem = {
      id: `${ctx.traceId}:accessibility_isochrones:[${lng},${lat}]`,
      source: 'computed',
      sourceUrl: '',
      toolName: 'accessibility_isochrones',
      capturedAt: new Date().toISOString(),
      geometryType: 'polygon',
      confidence: isFallback ? 'low' : 'high',
      tier: 0,
      assertions: [
        isFallback
          ? `Network routing unavailable (${String(annotations.fallbackReason ?? 'unknown')}); deterministic straight-line band geometry returned`
          : `Computed ${intervals.length} network walkshed isochrones (slope model: ${String(annotations.slope ?? 'n/a')})`,
        ...result.isochrones.map(iso => `Band ${iso.intervalMinutes} min covers ${iso.areaHectares} ha`),
        ...result.barrierCorridorsEncountered.map(b => `Barrier clipped: ${b}`),
      ],
    };

    return {
      content: [
        { type: 'json', data: result },
        { type: 'text', text: summaryText },
      ],
      evidence: [evidence],
    };
  },
};
