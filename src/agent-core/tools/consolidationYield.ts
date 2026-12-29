/**
 * ============================================================
 * FILE: src/agent-core/tools/consolidationYield.ts
 * PURPOSE:
 *   Tier-0, egress-free CapeWiseTool wrapping ConsolidationYieldService.evaluateYield
 *   (src/services/permitwise/ConsolidationYieldService.ts) for DMS 2015
 *   multi-parcel consolidation bulk uplift, setback dissolution, and rezoning ladder.
 *
 * RESPONSIBILITIES:
 *   - Validate all parcel polygon coordinates against EPSG:4326 and reject
 *     Null-Island [0, 0].
 *   - Execute ConsolidationYieldService.evaluateYield deterministically.
 *   - Emit structured JSON, concise text summary, and a Tier-0 EvidenceItem.
 * ============================================================
 */
import type {
  AgentToolContext,
  CapeWiseTool,
  EvidenceItem,
  ToolResult,
} from '../types';
import { ConsolidationYieldService } from '../../services/permitwise/ConsolidationYieldService';
import type {
  ConsolidationYieldRequest,
  ConsolidationYieldResult,
} from '../../types/consolidationYield';
import {
  NULL_ISLAND_EPSILON_EXACT,
  assertValidLngLat,
} from '../../utils/coordinateGuards';

export type ConsolidationYieldInput = ConsolidationYieldRequest;

function validateGeometryCoords(coords: unknown, parcelLabel: string): void {
  if (!Array.isArray(coords)) return;
  if (coords.length >= 2 && typeof coords[0] === 'number' && typeof coords[1] === 'number') {
    assertValidLngLat([coords[0], coords[1]], {
      tolerance: NULL_ISLAND_EPSILON_EXACT,
      order: 'null-first',
      messages: {
        nullIsland: () =>
          `Null-Island guardrail: refusing consolidation coordinate [0,0] in ${parcelLabel}`,
        nonFinite: () => `parcel geometry in ${parcelLabel} must contain finite numbers`,
        outOfBounds: (lng, lat) =>
          `parcel geometry in ${parcelLabel} out of EPSG:4326 range: [${lng}, ${lat}]`,
      },
    });
    return;
  }
  for (const child of coords) {
    validateGeometryCoords(child, parcelLabel);
  }
}

export const consolidationYieldTool: CapeWiseTool<ConsolidationYieldInput> = {
  name: 'consolidation_yield',
  description:
    'Evaluate statutory DMS 2015 consolidation yield, internal setback dissolution, unutilized bulk headroom, rezoning opportunity ladder, and Development Charges advisory across 2+ Cape Town parcels (Tier-0, egress-free).',
  inputSchema: {
    type: 'object',
    properties: {
      assemblyId: { type: 'string' },
      parcels: { type: 'array', items: { type: 'object' } },
      assemblyEvaluation: { type: 'object' },
      options: { type: 'object' },
    },
  },
  tier: 'planning',
  costEstimateCent: 0,
  requiresAuth: true,
  egress: [],
  handler: (input, ctx: AgentToolContext): ToolResult => {
    if (Array.isArray(input.parcels)) {
      for (const parcel of input.parcels) {
        if (parcel?.geometry?.geometry?.coordinates) {
          validateGeometryCoords(
            parcel.geometry.geometry.coordinates,
            parcel.erfNumber || parcel.sg26 || 'parcel'
          );
        }
      }
    }

    const result: ConsolidationYieldResult = ConsolidationYieldService.evaluateYield(input);

    const evidence: EvidenceItem = {
      id: `${ctx.traceId}:consolidation_yield`,
      source: 'computed',
      sourceUrl: '',
      toolName: 'consolidation_yield',
      capturedAt: result.evaluatedAt,
      geometryType: Array.isArray(input.parcels) && input.parcels.length > 0 ? 'polygon' : 'none',
      confidence: result.ok ? 'high' : 'low',
      tier: 0,
      assertions: result.ok
        ? [
            `Evaluated consolidation yield across ${result.totalParcels} parcels (${result.consolidated.consolidatedAreaSqm}m², contiguous=${result.isContiguous})`,
            `Permissible GFA: ${result.consolidated.permissibleGfaSqm}m² (lift ${result.lift.gfaLiftSqm}m² / ${result.lift.gfaLiftPercent}%); ${result.rezoningLadder.length} rezoning ladder options`,
          ]
        : [
            `Consolidation yield not computed: ${result.message ?? result.code ?? 'insufficient parcels'}`,
          ],
    };

    const summary = result.ok
      ? `Consolidation yield (${result.totalParcels} parcels, ${result.consolidated.consolidatedAreaSqm}m²): permissible GFA ${result.consolidated.permissibleGfaSqm}m² (lift +${result.lift.gfaLiftSqm}m² / ${result.lift.gfaLiftPercent}%). ${result.developmentCharges.disclaimer}`
      : `Consolidation yield could not be evaluated: ${result.message ?? result.code}.`;

    return {
      content: [
        { type: 'json', data: result },
        { type: 'text', text: summary },
      ],
      evidence: [evidence],
    };
  },
};
