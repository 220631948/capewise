/**
 * ============================================================
 * FILE: src/agent-core/tools/valuationEstimate.ts
 * PURPOSE:
 *   Thin server-side agent-core adapter for CapeWise comparable sales
 *   property valuation. Delegates to calculatePropertyValuation and
 *   filterAndRankComparables in src/services/valuationService.ts and emits
 *   a Tier-0 computed EvidenceItem with zero external egress.
 *
 * RESPONSIBILITIES:
 *   - Validate parcelAreaSqm and optional EPSG:4326 coordinates (rejecting [0,0]).
 *   - Delegate valuation estimation to calculatePropertyValuation.
 *   - Delegate distance-weighted comparable ranking to filterAndRankComparables.
 *   - Return structured JSON, concise advisory text, and Tier-0 EvidenceItem.
 *
 * ARCHITECTURE ROLE:
 *   Registered as 'valuation_estimate' in src/agent-core/tools/registry.ts
 *   for LLM-planned deal-underwriting workflows.
 *
 * KEY ELEMENTS:
 *   - ValuationEstimateInput / ValuationEstimateOutput
 *   - valuationEstimateTool: CapeWiseTool implementation
 *
 * DEPENDENCIES:
 *   - ../types (CapeWiseTool, ToolResult, AgentToolContext, EvidenceItem, LngLat)
 *   - ../../services/valuationService (calculatePropertyValuation, filterAndRankComparables)
 *   - ../../types/valuation (ComparableSale, ComparableFilterOptions, ValuationResult, FilteredComparableAnalysis)
 *   - ../../utils/coordinateGuards (assertValidLngLat, NULL_ISLAND_EPSILON_EXACT)
 *
 * DATA FLOW:
 *   Input:
 *     parcelAreaSqm, optional zoning, municipality, coordinates, recentSales,
 *     landValueZar, improvementValueZar, municipalValuationZar, filterOptions
 *   Output:
 *     ToolResult with ValuationEstimateOutput JSON + Tier-0 EvidenceItem
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Created as part of the thin underwriting adapter pack.
 *   - 2026-12-30: Added additive $step parcelSource/zoning adapters from
 *     cct_parcels and cct_zoning, municipalValuationZar roll fallback, and
 *     explicit needs_market_value advisory output when sale prices and roll
 *     values are absent.
 *
 * AI AGENT NOTES:
 *   - Pure server-side Tier-0 computation (costEstimateCent: 0, egress: []).
 *   - Valuation output is indicative market modeling, not a formal valuation certificate.
 * ============================================================
 */

import type {
  AgentToolContext,
  CapeWiseTool,
  EvidenceItem,
  LngLat,
  ToolResult,
} from '../types';
import {
  calculatePropertyValuation,
  filterAndRankComparables,
} from '../../services/valuationService';
import type {
  ComparableFilterOptions,
  ComparableSale,
  FilteredComparableAnalysis,
  ValuationResult,
} from '../../types/valuation';
import {
  NULL_ISLAND_EPSILON_EXACT,
  assertValidLngLat,
} from '../../utils/coordinateGuards';

export interface ValuationParcelSource {
  primaryAreaSqm?: number;
  parcels?: Array<{
    areaSqm?: number;
    currentZoning?: string;
  }>;
  features?: Array<{
    properties?: Record<string, unknown> | null;
  }>;
}

export interface ValuationZoningSource {
  zoneCode?: unknown;
  CODE?: unknown;
  ZONING_CODE?: unknown;
}

export interface ValuationEstimateInput {
  parcelAreaSqm?: number;
  parcelSource?: ValuationParcelSource | null;
  zoning?: string | ValuationZoningSource | null;
  zoningResult?: ValuationZoningSource | null;
  municipality?: string;
  coordinates?: LngLat;
  recentSales?: ComparableSale[];
  landValueZar?: number;
  improvementValueZar?: number;
  municipalValuationZar?: number | null;
  filterOptions?: Partial<ComparableFilterOptions>;
}

export interface ValuationEstimateOutput {
  status: 'estimated' | 'needs_market_value';
  parcelAreaSqm: number | null;
  zoning: string | null;
  valuation: ValuationResult;
  comparableAnalysis: FilteredComparableAnalysis;
  promptForMarketValue?: string;
}

function normalizeZoningCode(
  raw: ValuationEstimateInput['zoning'] | ValuationZoningSource | undefined
): string | null {
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed || trimmed.toLowerCase() === 'unknown') return null;
    return trimmed;
  }
  if (raw && typeof raw === 'object') {
    const candidate = raw.zoneCode ?? raw.CODE ?? raw.ZONING_CODE;
    if (typeof candidate === 'string') {
      const trimmed = candidate.trim();
      if (!trimmed || trimmed.toLowerCase() === 'unknown') return null;
      return trimmed;
    }
  }
  return null;
}

function extractAreaFromParcelSource(
  source: ValuationParcelSource | null | undefined
): number | undefined {
  if (!source || typeof source !== 'object') return undefined;
  if (
    typeof source.primaryAreaSqm === 'number' &&
    Number.isFinite(source.primaryAreaSqm) &&
    source.primaryAreaSqm > 0
  ) {
    return source.primaryAreaSqm;
  }
  if (Array.isArray(source.parcels)) {
    for (const parcel of source.parcels) {
      if (
        parcel &&
        typeof parcel.areaSqm === 'number' &&
        Number.isFinite(parcel.areaSqm) &&
        parcel.areaSqm > 0
      ) {
        return parcel.areaSqm;
      }
    }
  }
  if (Array.isArray(source.features)) {
    for (const feature of source.features) {
      const props = feature?.properties;
      if (!props || typeof props !== 'object') continue;
      const raw = props.areaSqm ?? props.Shape__Area ?? props.AREA;
      const parsed = typeof raw === 'number' ? raw : typeof raw === 'string' ? Number(raw) : NaN;
      if (Number.isFinite(parsed) && parsed > 0) {
        return Math.round(parsed);
      }
    }
  }
  return undefined;
}

function extractZoningFromParcelSource(
  source: ValuationParcelSource | null | undefined
): string | null {
  if (!source || typeof source !== 'object') return null;
  if (Array.isArray(source.parcels)) {
    for (const parcel of source.parcels) {
      const normalized = normalizeZoningCode(parcel?.currentZoning);
      if (normalized) return normalized;
    }
  }
  if (Array.isArray(source.features)) {
    for (const feature of source.features) {
      const props = feature?.properties;
      if (!props || typeof props !== 'object') continue;
      const normalized = normalizeZoningCode(
        typeof props.ZONING === 'string' ? props.ZONING : undefined
      );
      if (normalized) return normalized;
    }
  }
  return null;
}

function mapConfidence(
  category: 'High' | 'Moderate' | 'Low' | null
): 'high' | 'medium' | 'low' {
  if (category === 'High') return 'high';
  if (category === 'Moderate') return 'medium';
  return 'low';
}

export const valuationEstimateTool: CapeWiseTool<ValuationEstimateInput> = {
  name: 'valuation_estimate',
  description:
    'Estimate indicative property market value from comparable sales and municipal roll inputs using distance-weighted ZAR/m² modeling.',
  inputSchema: {
    type: 'object',
    properties: {
      parcelAreaSqm: {
        type: 'number',
        minimum: 1,
        description:
          'Subject parcel extent in square metres (or resolved from cct_parcels via primaryAreaSqm / parcelSource).',
      },
      parcelSource: {
        type: 'object',
        description:
          'Optional $step output object from cct_parcels providing primaryAreaSqm, parcels, or GeoJSON features.',
      },
      zoning: {
        type: 'string',
        description:
          'Optional CoCT zoning designation (e.g. SR1, GR4, GB1) or $step reference to cct_zoning.zoneCode.',
      },
      zoningResult: {
        type: 'object',
        description: 'Optional $step output object from cct_zoning.',
      },
      municipality: {
        type: 'string',
        description: 'Optional municipality name (defaults to City of Cape Town).',
      },
      coordinates: {
        type: 'array',
        items: { type: 'number' },
        minItems: 2,
        maxItems: 2,
        description: 'Optional subject parcel coordinates [lng, lat] in EPSG:4326.',
      },
      recentSales: {
        type: 'array',
        description: 'Optional comparable sale records with price, areaSqm, date, and distanceMeter.',
      },
      landValueZar: {
        type: 'number',
        description: 'Optional municipal roll land value in ZAR for fallback valuation.',
      },
      improvementValueZar: {
        type: 'number',
        description: 'Optional municipal roll improvement value in ZAR for fallback valuation.',
      },
      municipalValuationZar: {
        type: 'number',
        description: 'Optional total municipal valuation in ZAR for variance calculation.',
      },
      filterOptions: {
        type: 'object',
        description: 'Optional comparable filter overrides (radiusMeters, maxRecencyMonths, sameZoningOnly).',
      },
    },
  },
  tier: 'analytics',
  costEstimateCent: 0,
  requiresAuth: true,
  egress: [],
  handler: (input: ValuationEstimateInput, ctx: AgentToolContext): ToolResult => {
    if (
      input?.parcelAreaSqm !== undefined &&
      (!Number.isFinite(input.parcelAreaSqm) || input.parcelAreaSqm <= 0)
    ) {
      throw new Error('parcelAreaSqm must be a positive finite number');
    }

    const resolvedAreaSqm =
      input?.parcelAreaSqm !== undefined
        ? input.parcelAreaSqm
        : extractAreaFromParcelSource(input?.parcelSource);

    const resolvedZoning =
      normalizeZoningCode(input?.zoning) ??
      normalizeZoningCode(input?.zoningResult) ??
      extractZoningFromParcelSource(input?.parcelSource);

    if (input?.coordinates !== undefined) {
      assertValidLngLat(input.coordinates, {
        tolerance: NULL_ISLAND_EPSILON_EXACT,
        order: 'null-first',
        messages: {
          nullIsland: () =>
            'Null-Island guardrail: refusing to evaluate valuation at [0,0]',
          nonFinite: () => 'coordinates must contain finite numbers',
          outOfBounds: (lng, lat) =>
            `coordinates out of range: lng ${lng} ([-180,180]), lat ${lat} ([-90,90])`,
        },
      });
    }

    const sales = Array.isArray(input?.recentSales) ? input.recentSales : [];
    const municipalRollTotal =
      input?.municipalValuationZar !== undefined && input.municipalValuationZar !== null
        ? input.municipalValuationZar
        : input?.landValueZar !== undefined
          ? input.landValueZar + (input.improvementValueZar ?? 0)
          : null;

    if (
      resolvedAreaSqm === undefined &&
      !(
        typeof municipalRollTotal === 'number' &&
        Number.isFinite(municipalRollTotal) &&
        municipalRollTotal > 0
      )
    ) {
      throw new Error('parcelAreaSqm must be a positive finite number');
    }

    const effectiveLandValue =
      input?.landValueZar !== undefined
        ? input.landValueZar
        : typeof input?.municipalValuationZar === 'number' &&
            Number.isFinite(input.municipalValuationZar) &&
            input.municipalValuationZar > 0
          ? input.municipalValuationZar
          : undefined;

    const valuation = calculatePropertyValuation(
      resolvedAreaSqm,
      resolvedZoning ?? undefined,
      input?.municipality ?? 'City of Cape Town',
      sales,
      effectiveLandValue,
      input?.improvementValueZar
    );

    const comparableAnalysis = filterAndRankComparables(
      input?.coordinates,
      resolvedAreaSqm,
      resolvedZoning ?? undefined,
      municipalRollTotal,
      sales,
      input?.filterOptions
    );

    const primaryEstimate =
      comparableAnalysis.distanceWeightedValuationZar ?? valuation.estimatedValue;

    if (primaryEstimate === null) {
      const areaSummary =
        resolvedAreaSqm !== undefined ? `${Math.round(resolvedAreaSqm)} m²` : 'unspecified area';
      const zoningSummary = resolvedZoning ? `, zoning ${resolvedZoning}` : '';
      const promptForMarketValue =
        `Resolved parcel metadata (${areaSummary}${zoningSummary}), but no comparable sale prices or municipal roll valuation were supplied. ` +
        'The City of Cape Town Property FeatureServer does not publish statutory valuation figures or deeds sale prices. ' +
        'Please provide a ZAR municipal valuation or comparable sale records to compute an indicative market valuation estimate.';

      const output: ValuationEstimateOutput = {
        status: 'needs_market_value',
        parcelAreaSqm: resolvedAreaSqm ?? null,
        zoning: resolvedZoning,
        valuation,
        comparableAnalysis,
        promptForMarketValue,
      };

      const evidence: EvidenceItem = {
        id: `${ctx.traceId}:valuation_estimate`,
        source: 'computed',
        sourceUrl: '',
        toolName: 'valuation_estimate',
        capturedAt: new Date().toISOString(),
        geometryType: input?.coordinates ? 'point' : 'none',
        confidence: 'low',
        tier: 0,
        assertions: [
          `Resolved subject parcel inputs: ${areaSummary}${zoningSummary}.`,
          'Market valuation or comparable sales required: CoCT Property FeatureServer does not publish sale prices or municipal roll valuations.',
        ],
      };

      return {
        content: [
          { type: 'json', data: output },
          { type: 'text', text: promptForMarketValue },
        ],
        evidence: [evidence],
      };
    }

    const output: ValuationEstimateOutput = {
      status: 'estimated',
      parcelAreaSqm: resolvedAreaSqm ?? null,
      zoning: resolvedZoning,
      valuation,
      comparableAnalysis,
    };

    const estimateLabel = `R${Math.round(primaryEstimate).toLocaleString('en-ZA')}`;
    const areaLabel =
      resolvedAreaSqm !== undefined ? `${resolvedAreaSqm} m²` : 'unspecified parcel extent';

    const assertions: string[] = [
      `Indicative valuation estimate: ${estimateLabel} via ${valuation.valuationMethod} for ${areaLabel}.`,
      `Filtered ${comparableAnalysis.filteredCount} of ${comparableAnalysis.totalAvailable} comparable sale(s); median ${
        comparableAnalysis.medianPricePerSqm !== null
          ? `R${comparableAnalysis.medianPricePerSqm.toLocaleString('en-ZA')}/m²`
          : 'n/a'
      }.`,
    ];
    if (comparableAnalysis.valuationVariancePercent !== null) {
      assertions.push(
        `Variance vs municipal roll: ${comparableAnalysis.valuationVariancePercent > 0 ? '+' : ''}${comparableAnalysis.valuationVariancePercent}%.`
      );
    }

    const evidence: EvidenceItem = {
      id: `${ctx.traceId}:valuation_estimate`,
      source: 'computed',
      sourceUrl: '',
      toolName: 'valuation_estimate',
      capturedAt: new Date().toISOString(),
      geometryType: input?.coordinates ? 'point' : 'none',
      confidence: mapConfidence(
        comparableAnalysis.filteredCount > 0
          ? comparableAnalysis.confidenceCategory
          : valuation.confidenceCategory
      ),
      tier: 0,
      assertions,
    };

    return {
      content: [
        { type: 'json', data: output },
        {
          type: 'text',
          text: `Estimated indicative property value: ${estimateLabel} (${valuation.valuationMethod}; ${comparableAnalysis.filteredCount} filtered comparable(s)).`,
        },
      ],
      evidence: [evidence],
    };
  },
};
