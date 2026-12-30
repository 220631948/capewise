/**
 * ============================================================
 * FILE: src/agent-core/tools/valuationEstimate.ts
 * PURPOSE:
 *   Thin server-side Tier-0 agent-core adapter for CapeWise comparable sales
 *   property valuation. Delegates to calculatePropertyValuation and
 *   filterAndRankComparables in src/services/valuationService.ts and emits
 *   a Tier-0 computed EvidenceItem with zero external egress.
 *
 * RESPONSIBILITIES:
 *   - Validate parcelAreaSqm and optional EPSG:4326 coordinates on subject
 *     and comparable sales (rejecting Null-Island [0, 0]).
 *   - Delegate valuation estimation to calculatePropertyValuation.
 *   - Delegate distance-weighted comparable ranking to filterAndRankComparables.
 *   - Return structured JSON (including advisory notice), concise text, and
 *     a Tier-0 EvidenceItem.
 *
 * ARCHITECTURE ROLE:
 *   Registered as 'valuation_estimate' in src/agent-core/tools/registry.ts
 *   for LLM-planned and deterministic deal-underwriting workflows.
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
 *     parcelAreaSqm, optional zoning, municipality, coordinates/parcelCoordinates,
 *     recentSales/recentSalesNearby, landValueZar/landValue,
 *     improvementValueZar/improvementValue, municipalValuationZar, filterOptions
 *   Output:
 *     ToolResult with ValuationEstimateOutput JSON + Tier-0 EvidenceItem
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Created as part of the Tier-0 underwriting adapter pack;
 *     unified canonical and legacy alias fields with Null-Island guards.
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

export interface ValuationEstimateInput {
  parcelAreaSqm: number;
  zoning?: string;
  municipality?: string;
  coordinates?: LngLat;
  parcelCoordinates?: LngLat;
  recentSales?: ComparableSale[];
  recentSalesNearby?: ComparableSale[];
  landValueZar?: number;
  landValue?: number;
  improvementValueZar?: number;
  improvementValue?: number;
  municipalValuationZar?: number | null;
  filterOptions?: Partial<ComparableFilterOptions>;
}

export interface ValuationEstimateOutput {
  valuation: ValuationResult;
  comparableAnalysis: FilteredComparableAnalysis;
  advisory: string;
}

const VALUATION_ADVISORY =
  'Indicative automated valuation estimate derived from supplied comparable sales and/or municipal roll attributes. Not a formal SACPVP registered valuation certificate.';

function mapConfidence(
  category: 'High' | 'Moderate' | 'Low' | null
): 'high' | 'medium' | 'low' {
  if (category === 'High') return 'high';
  if (category === 'Moderate') return 'medium';
  return 'low';
}

function validateOptionalLngLat(coord: LngLat | undefined, label: string): void {
  if (!coord) return;
  assertValidLngLat(coord, {
    tolerance: NULL_ISLAND_EPSILON_EXACT,
    order: 'null-first',
    messages: {
      nullIsland: () => `Null-Island guardrail: refusing ${label} at [0,0]`,
      nonFinite: () => `${label} must contain finite numbers`,
      outOfBounds: (lng, lat) =>
        `${label} out of EPSG:4326 range: lng ${lng} ([-180,180]), lat ${lat} ([-90,90])`,
    },
  });
}

export const valuationEstimateTool: CapeWiseTool<ValuationEstimateInput> = {
  name: 'valuation_estimate',
  description:
    'Estimate indicative property market value from comparable sales and municipal roll inputs using distance-weighted ZAR/m² modeling (Tier-0, egress-free).',
  inputSchema: {
    type: 'object',
    properties: {
      parcelAreaSqm: {
        type: 'number',
        minimum: 1,
        description: 'Subject parcel extent in square metres.',
      },
      zoning: {
        type: 'string',
        description: 'Optional CoCT zoning designation (e.g. SR1, GR4, GB1).',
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
      parcelCoordinates: {
        type: 'array',
        items: { type: 'number' },
        minItems: 2,
        maxItems: 2,
        description: 'Alias for coordinates [lng, lat] in EPSG:4326.',
      },
      recentSales: {
        type: 'array',
        items: { type: 'object' },
        description: 'Optional comparable sale records with price, areaSqm, date, and distanceMeter.',
      },
      recentSalesNearby: {
        type: 'array',
        items: { type: 'object' },
        description: 'Alias for recentSales.',
      },
      landValueZar: {
        type: 'number',
        minimum: 0,
        description: 'Optional municipal roll land value in ZAR for fallback valuation.',
      },
      landValue: {
        type: 'number',
        minimum: 0,
        description: 'Alias for landValueZar.',
      },
      improvementValueZar: {
        type: 'number',
        minimum: 0,
        description: 'Optional municipal roll improvement value in ZAR for fallback valuation.',
      },
      improvementValue: {
        type: 'number',
        minimum: 0,
        description: 'Alias for improvementValueZar.',
      },
      municipalValuationZar: {
        type: ['number', 'null'],
        description: 'Optional total municipal valuation in ZAR for variance calculation.',
      },
      filterOptions: {
        type: 'object',
        description: 'Optional comparable filter overrides (radiusMeters, maxRecencyMonths, sameZoningOnly).',
      },
    },
    required: ['parcelAreaSqm'],
  },
  tier: 'analytics',
  costEstimateCent: 0,
  requiresAuth: true,
  egress: [],
  handler: (input: ValuationEstimateInput, ctx: AgentToolContext): ToolResult => {
    if (!Number.isFinite(input?.parcelAreaSqm) || input.parcelAreaSqm <= 0) {
      throw new Error('parcelAreaSqm must be a positive finite number');
    }

    const subjectCoords = input.coordinates ?? input.parcelCoordinates;
    validateOptionalLngLat(subjectCoords, 'coordinates');

    const sales = Array.isArray(input.recentSales)
      ? input.recentSales
      : Array.isArray(input.recentSalesNearby)
        ? input.recentSalesNearby
        : [];
    for (const sale of sales) {
      if (sale?.coordinates) {
        validateOptionalLngLat(
          sale.coordinates,
          `comparable sale ${sale.id || 'unknown'} coordinates`
        );
      }
    }

    const landVal = input.landValueZar ?? input.landValue;
    const improvementVal = input.improvementValueZar ?? input.improvementValue;
    const municipalRollTotal =
      input.municipalValuationZar !== undefined
        ? input.municipalValuationZar
        : landVal !== undefined
          ? landVal + (improvementVal ?? 0)
          : null;

    const valuation = calculatePropertyValuation(
      input.parcelAreaSqm,
      input.zoning,
      input.municipality ?? 'City of Cape Town',
      sales,
      landVal,
      improvementVal
    );

    const comparableAnalysis = filterAndRankComparables(
      subjectCoords,
      input.parcelAreaSqm,
      input.zoning,
      municipalRollTotal,
      sales,
      input.filterOptions
    );

    const output: ValuationEstimateOutput = {
      valuation,
      comparableAnalysis,
      advisory: VALUATION_ADVISORY,
    };

    const primaryEstimate =
      comparableAnalysis.distanceWeightedValuationZar ?? valuation.estimatedValue;
    const estimateLabel =
      primaryEstimate !== null
        ? `R${Math.round(primaryEstimate).toLocaleString('en-ZA')}`
        : 'unavailable';

    const assertions: string[] = [
      `Indicative valuation estimate: ${estimateLabel} via ${valuation.valuationMethod} for ${input.parcelAreaSqm} m².`,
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
      geometryType: subjectCoords ? 'point' : 'none',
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
          text: `Estimated indicative property value: ${estimateLabel} (${valuation.valuationMethod}; ${comparableAnalysis.filteredCount} filtered comparable(s)). ${VALUATION_ADVISORY}`,
        },
      ],
      evidence: [evidence],
    };
  },
};
