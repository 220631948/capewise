/**
 * ============================================================
 * FILE: src/agent-core/tools/valuationEstimate.ts
 * PURPOSE:
 *   Tier-0, egress-free CapeWiseTool wrapping the deterministic
 *   comparable-sales and municipal-roll valuation engine in
 *   src/services/valuationService.ts.
 *
 * RESPONSIBILITIES:
 *   - Validate parcel coordinates and comparable coordinates against
 *     EPSG:4326 bounds and reject Null-Island [0, 0].
 *   - Execute calculatePropertyValuation and filterAndRankComparables.
 *   - Emit structured JSON, concise text summary, and a Tier-0 EvidenceItem.
 *
 * ARCHITECTURE ROLE:
 *   Registered as 'valuation_estimate' in src/agent-core/tools/registry.ts.
 *   Pure local computation with zero external egress and zero cost.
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
  parcelCoordinates?: LngLat;
  recentSalesNearby?: ComparableSale[];
  landValue?: number;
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
    'Estimate Cape Town property market value from comparable sales and/or municipal roll values, with distance-weighted comparable filtering and confidence scoring (Tier-0, egress-free).',
  inputSchema: {
    type: 'object',
    properties: {
      parcelAreaSqm: { type: 'number', minimum: 1 },
      zoning: { type: 'string' },
      municipality: { type: 'string' },
      parcelCoordinates: {
        type: 'array',
        items: { type: 'number' },
        minItems: 2,
        maxItems: 2,
      },
      recentSalesNearby: { type: 'array', items: { type: 'object' } },
      landValue: { type: 'number', minimum: 0 },
      improvementValue: { type: 'number', minimum: 0 },
      municipalValuationZar: { type: ['number', 'null'] },
      filterOptions: { type: 'object' },
    },
    required: ['parcelAreaSqm'],
  },
  tier: 'analytics',
  costEstimateCent: 0,
  requiresAuth: true,
  egress: [],
  handler: (input, ctx: AgentToolContext): ToolResult => {
    if (!Number.isFinite(input.parcelAreaSqm) || input.parcelAreaSqm <= 0) {
      throw new Error('parcelAreaSqm must be a positive finite number');
    }

    validateOptionalLngLat(input.parcelCoordinates, 'parcelCoordinates');
    if (Array.isArray(input.recentSalesNearby)) {
      for (const sale of input.recentSalesNearby) {
        if (sale?.coordinates) {
          validateOptionalLngLat(sale.coordinates, `comparable sale ${sale.id || 'unknown'} coordinates`);
        }
      }
    }

    const valuation = calculatePropertyValuation(
      input.parcelAreaSqm,
      input.zoning,
      input.municipality ?? 'City of Cape Town',
      input.recentSalesNearby,
      input.landValue,
      input.improvementValue
    );

    const municipalRollZar =
      input.municipalValuationZar !== undefined
        ? input.municipalValuationZar
        : input.landValue !== undefined
          ? input.landValue + (input.improvementValue ?? 0)
          : null;

    const comparableAnalysis = filterAndRankComparables(
      input.parcelCoordinates,
      input.parcelAreaSqm,
      input.zoning,
      municipalRollZar,
      input.recentSalesNearby,
      input.filterOptions
    );

    const output: ValuationEstimateOutput = {
      valuation,
      comparableAnalysis,
      advisory: VALUATION_ADVISORY,
    };

    const estimatedLabel =
      valuation.estimatedValue !== null
        ? `R${Math.round(valuation.estimatedValue).toLocaleString('en-ZA')}`
        : 'unavailable';

    const evidence: EvidenceItem = {
      id: `${ctx.traceId}:valuation_estimate`,
      source: 'computed',
      sourceUrl: '',
      toolName: 'valuation_estimate',
      capturedAt: new Date().toISOString(),
      geometryType: input.parcelCoordinates ? 'point' : 'none',
      confidence:
        valuation.confidenceCategory === 'High'
          ? 'high'
          : valuation.confidenceCategory === 'Moderate'
            ? 'medium'
            : 'low',
      tier: 0,
      assertions: [
        `Valuation estimate (${valuation.valuationMethod}): ${estimatedLabel} for ${input.parcelAreaSqm}m²`,
        `Filtered ${comparableAnalysis.filteredCount}/${comparableAnalysis.totalAvailable} comparable sales (confidence ${comparableAnalysis.confidenceScore}/100)`,
      ],
    };

    return {
      content: [
        { type: 'json', data: output },
        {
          type: 'text',
          text: `Estimated value: ${estimatedLabel} via ${valuation.valuationMethod} (${comparableAnalysis.filteredCount} comparable(s) matched). ${VALUATION_ADVISORY}`,
        },
      ],
      evidence: [evidence],
    };
  },
};
