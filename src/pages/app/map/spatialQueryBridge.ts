/**
 * ============================================================
 * FILE: src/pages/app/map/spatialQueryBridge.ts
 * PURPOSE:
 *   Pure protocol helpers bridging SpatialCommandBar natural-language queries,
 *   useMapFilters structured MapLibre filters, UnifiedIntelligenceRail SSE
 *   streaming runs, and AgentScratchpadLayers bidirectional evidence highlighting.
 *
 * RESPONSIBILITIES:
 *   - Map SpatialQueryFilters fields (municipality, zoning, priceMin, priceMax,
 *     propertyExtentsMin, propertyExtentsMax, keyword) into Partial<MapFilters>
 *     suitable for replaceMapFilters without dropping parsed attributes.
 *   - Detect analytical / multi-step GIS queries that should route into
 *     UnifiedIntelligenceRail over /api/agent/stream.
 *   - Stamp deterministic properties.id / evidenceId / stepId / toolName onto
 *     every GeoJSON feature added to agentScratchpadStore so MapLibre highlight
 *     expressions match activeEvidenceId.
 *
 * ARCHITECTURE ROLE:
 *   Shared pure logic consumed by MapPage.tsx, SpatialCommandBar.tsx, and
 *   UnifiedIntelligenceRail.tsx. Kept free of DOM and React dependencies for
 *   deterministic unit testing.
 *
 * KEY ELEMENTS:
 *   - mapSpatialQueryToMapFilters
 *   - isAnalyticalSpatialQuery
 *   - stampScratchpadFeatures
 *   - AGENT_SCRATCHPAD_INTERACTIVE_LAYER_IDS
 *
 * DEPENDENCIES:
 *   - geojson (Feature)
 *   - @/hooks/useMapFilters (MapFilters)
 *   - @/services/geminiService (SpatialQueryFilters)
 *
 * DATA FLOW:
 *   Input: Parsed SpatialQueryFilters, raw query text, or streamed GeoJSON features.
 *   Output: Normalized MapFilters payload, analytical-intent boolean, or ID-stamped Features.
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial creation for unified map-agent protocol and consolidated AI rail.
 *
 * AI AGENT NOTES:
 *   - Keep pure and side-effect-free so unit tests run directly under tsx --test.
 * ============================================================
 */

import type { Feature } from 'geojson';
import type { MapFilters } from '@/hooks/useMapFilters';
import type { SpatialQueryFilters } from '@/services/geminiService';

export const AGENT_SCRATCHPAD_INTERACTIVE_LAYER_IDS = [
  'agent-scratchpad-fill',
  'agent-scratchpad-line',
  'agent-scratchpad-point',
] as const;

export interface MappedSpatialFiltersResult {
  filters: Partial<MapFilters>;
  hasStructuredFilters: boolean;
  locations: string[];
}

function normalizeMunicipalityName(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (trimmed.toLowerCase() === 'cape town') {
    return 'City of Cape Town';
  }
  return trimmed;
}

function parseFiniteNonNegative(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    return null;
  }
  return value;
}

/**
 * Converts parsed SpatialQueryFilters from SpatialCommandBar / geminiService
 * into the unified MapFilters shape consumed by useMapFilters / MapLibre.
 */
export function mapSpatialQueryToMapFilters(
  spatial: SpatialQueryFilters | null | undefined,
): MappedSpatialFiltersResult {
  if (!spatial || typeof spatial !== 'object') {
    return { filters: {}, hasStructuredFilters: false, locations: [] };
  }

  const locations: string[] = [];
  if (typeof spatial.municipality === 'string' && spatial.municipality.trim()) {
    const normalized = normalizeMunicipalityName(spatial.municipality);
    if (normalized) locations.push(normalized);
  }

  const zoning = Array.isArray(spatial.zoning)
    ? Array.from(
        new Set(
          spatial.zoning
            .filter((z): z is string => typeof z === 'string')
            .map((z) => z.trim())
            .filter(Boolean),
        ),
      )
    : [];

  const priceMin = parseFiniteNonNegative(spatial.priceMin);
  const priceMax = parseFiniteNonNegative(spatial.priceMax);
  const areaMin = parseFiniteNonNegative(spatial.propertyExtentsMin);
  const areaMax = parseFiniteNonNegative(spatial.propertyExtentsMax);

  const keyword =
    typeof spatial.keyword === 'string' && spatial.keyword.trim()
      ? spatial.keyword.trim()
      : null;

  const features = keyword ? [keyword] : [];

  const hasStructuredFilters =
    locations.length > 0 ||
    zoning.length > 0 ||
    priceMin !== null ||
    priceMax !== null ||
    areaMin !== null ||
    areaMax !== null ||
    features.length > 0;

  return {
    filters: {
      locations,
      zoning,
      zonings: zoning,
      priceMin,
      priceMax,
      areaMin,
      areaMax,
      features,
    },
    hasStructuredFilters,
    locations,
  };
}

const ANALYTICAL_QUERY_PATTERNS: readonly RegExp[] = [
  /\b\d+\s*(?:m|km|meter|meters|metre|metres)\s*(?:buffer|radius|around|within|of)\b/i,
  /\b(?:buffer|radius|catchment|proximity|within\s+\d+)\b/i,
  /\b(?:due\s+diligence|feasibility|development\s+precedent|precedents?)\b/i,
  /\b(?:flood\s*risk|floodplain|stormwater|wildfire|ndvi|vegetation\s+index|environmental\s+hazard)\b/i,
  /\b(?:heritage|hpoz|section\s*34|nhra)\b/i,
  /\b(?:comparable\s+sales|comparables|comps|udz|section\s*13\s*quad|tax\s+incentive)\b/i,
  /\b(?:analy[sz]e|investigate|assess|audit|report|summarize|explain)\b/i,
];

/**
 * Returns true when a natural-language query requests multi-step GIS analysis
 * (buffers, due diligence, flood/heritage checks, comparables) that should be
 * executed in UnifiedIntelligenceRail via /api/agent/stream.
 */
export function isAnalyticalSpatialQuery(query: string): boolean {
  const trimmed = (query || '').trim();
  if (!trimmed) return false;
  return ANALYTICAL_QUERY_PATTERNS.some((pattern) => pattern.test(trimmed));
}

export interface ScratchpadFeatureMeta {
  evidenceId: string;
  stepId: string;
  toolName: string;
}

/**
 * Stamps deterministic highlight linkage (`properties.id`, `properties.evidenceId`,
 * `properties.stepId`, `properties.toolName`) onto GeoJSON features before storing
 * them in useAgentScratchpadStore so AgentScratchpadLayers paint expressions
 * (`['==', ['get', 'id'], activeEvidenceId ?? '']`) synchronize bidirectionally.
 */
export function stampScratchpadFeatures(
  rawFeatures: readonly Feature[],
  meta: ScratchpadFeatureMeta,
): Feature[] {
  const resolvedId = (meta.evidenceId || meta.stepId).trim();
  return rawFeatures
    .filter((f): f is Feature => Boolean(f && typeof f === 'object' && f.geometry))
    .map((feature) => {
      const existingProps =
        feature.properties && typeof feature.properties === 'object'
          ? feature.properties
          : {};
      const existingId =
        typeof existingProps.evidenceId === 'string' && existingProps.evidenceId.trim()
          ? existingProps.evidenceId.trim()
          : typeof existingProps.id === 'string' && existingProps.id.trim()
            ? existingProps.id.trim()
            : '';

      const finalId = existingId || resolvedId;

      return {
        ...feature,
        properties: {
          ...existingProps,
          id: finalId,
          evidenceId: finalId,
          stepId: existingProps.stepId ?? meta.stepId,
          toolName: existingProps.toolName ?? meta.toolName,
        },
      };
    });
}
