/**
 * ============================================================
 * FILE: src/agent-core/tools/parcelMcdaCompare.ts
 * PURPOSE:
 *   Tier-0, egress-free CapeWiseTool wrapping assembleComparisonDossier and
 *   scoreComparisonDossierEntries from src/services/comparisonDossierService.ts
 *   for deterministic multi-parcel MCDA ranking.
 *
 * RESPONSIBILITIES:
 *   - Validate any supplied item coordinates against EPSG:4326 and reject
 *     Null-Island [0, 0].
 *   - Assemble the canonical ComparisonDossier and compute MCDA rankings.
 *   - Preserve COCT_DMS_2015_STATUTORY_DISCLAIMER in JSON and text outputs.
 *   - Emit a Tier-0 EvidenceItem.
 * ============================================================
 */
import type {
  AgentToolContext,
  CapeWiseTool,
  EvidenceItem,
  ToolResult,
} from '../types';
import {
  DEFAULT_SCENARIO_WEIGHTS,
  assembleComparisonDossier,
  scoreComparisonDossierEntries,
  type ComparisonDossier,
  type DossierSourceItem,
  type ScenarioScore,
  type ScenarioWeights,
} from '../../services/comparisonDossierService';
import {
  NULL_ISLAND_EPSILON_EXACT,
  assertValidLngLat,
} from '../../utils/coordinateGuards';

export interface ParcelMcdaCompareInput {
  items: DossierSourceItem[];
  weights?: Partial<ScenarioWeights>;
  generatedAt?: string;
}

export interface ParcelMcdaCompareOutput {
  dossier: ComparisonDossier;
  scores: ScenarioScore[];
  statutoryDisclaimer: string;
}

function validateItemCoordinates(item: DossierSourceItem): void {
  const raw = item.data as Record<string, unknown> | undefined;
  if (!raw || typeof raw !== 'object') return;
  const center = raw.center as { lng?: unknown; lat?: unknown } | [unknown, unknown] | undefined;
  if (Array.isArray(center) && center.length >= 2) {
    assertValidLngLat([Number(center[0]), Number(center[1])], {
      tolerance: NULL_ISLAND_EPSILON_EXACT,
      order: 'null-first',
      messages: {
        nullIsland: () => `Null-Island guardrail: refusing center [0,0] on item ${item.id}`,
        nonFinite: () => `center on item ${item.id} must contain finite numbers`,
        outOfBounds: (lng, lat) => `center on item ${item.id} out of EPSG:4326 range: [${lng}, ${lat}]`,
      },
    });
  } else if (center && typeof center === 'object' && 'lng' in center && 'lat' in center) {
    assertValidLngLat([Number(center.lng), Number(center.lat)], {
      tolerance: NULL_ISLAND_EPSILON_EXACT,
      order: 'null-first',
      messages: {
        nullIsland: () => `Null-Island guardrail: refusing center [0,0] on item ${item.id}`,
        nonFinite: () => `center on item ${item.id} must contain finite numbers`,
        outOfBounds: (lng, lat) => `center on item ${item.id} out of EPSG:4326 range: [${lng}, ${lat}]`,
      },
    });
  }
}

export const parcelMcdaCompareTool: CapeWiseTool<ParcelMcdaCompareInput> = {
  name: 'parcel_mcda_compare',
  description:
    'Assemble a canonical comparison dossier and deterministically rank 2 to 4 Cape Town candidate parcels by extent, affordability, and evidence completeness using weighted MCDA (Tier-0, egress-free).',
  inputSchema: {
    type: 'object',
    properties: {
      items: { type: 'array', items: { type: 'object' }, minItems: 2, maxItems: 4 },
      weights: {
        type: 'object',
        properties: {
          extent: { type: 'number', minimum: 0 },
          affordability: { type: 'number', minimum: 0 },
          evidence: { type: 'number', minimum: 0 },
        },
      },
      generatedAt: { type: 'string' },
    },
    required: ['items'],
  },
  tier: 'analytics',
  costEstimateCent: 0,
  requiresAuth: true,
  egress: [],
  handler: (input, ctx: AgentToolContext): ToolResult => {
    if (!Array.isArray(input.items) || input.items.length < 2) {
      throw new Error('parcel_mcda_compare requires at least 2 candidate items');
    }

    for (const item of input.items) {
      validateItemCoordinates(item);
    }

    const weights: ScenarioWeights = {
      extent: input.weights?.extent ?? DEFAULT_SCENARIO_WEIGHTS.extent,
      affordability: input.weights?.affordability ?? DEFAULT_SCENARIO_WEIGHTS.affordability,
      evidence: input.weights?.evidence ?? DEFAULT_SCENARIO_WEIGHTS.evidence,
    };

    const dossier = assembleComparisonDossier(
      input.items,
      {},
      weights,
      input.generatedAt
    );
    const scores = scoreComparisonDossierEntries(dossier.entries, weights);

    const output: ParcelMcdaCompareOutput = {
      dossier,
      scores,
      statutoryDisclaimer: dossier.statutoryDisclaimer,
    };

    const top = scores[0];
    const evidence: EvidenceItem = {
      id: `${ctx.traceId}:parcel_mcda_compare`,
      source: 'computed',
      sourceUrl: '',
      toolName: 'parcel_mcda_compare',
      capturedAt: dossier.generatedAt,
      geometryType: 'none',
      confidence: 'high',
      tier: 0,
      assertions: [
        `Ranked ${scores.length} candidate parcels with MCDA weights (extent=${weights.extent}, affordability=${weights.affordability}, evidence=${weights.evidence})`,
        top
          ? `Top ranked candidate: ${top.label} (score ${top.total ?? 'N/A'}/100, rank #${top.rank})`
          : 'No scorable candidates',
      ],
    };

    return {
      content: [
        { type: 'json', data: output },
        {
          type: 'text',
          text: `MCDA ranked ${scores.length} candidate parcels; #1 is ${top?.label ?? 'none'} (${top?.total ?? 'N/A'}/100). ${dossier.statutoryDisclaimer}`,
        },
      ],
      evidence: [evidence],
    };
  },
};
