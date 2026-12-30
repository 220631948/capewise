/**
 * ============================================================
 * FILE: src/agent-core/tools/parcelMcdaCompare.ts
 * PURPOSE:
 *   Thin server-side Tier-0 agent-core adapter for multi-parcel MCDA comparison
 *   and ranking. Delegates to assembleComparisonDossier and
 *   scoreComparisonDossierEntries in src/services/comparisonDossierService.ts
 *   and emits a Tier-0 computed EvidenceItem with zero external egress.
 *
 * RESPONSIBILITIES:
 *   - Validate candidate items (>= 2), optional item coordinates against
 *     EPSG:4326 (rejecting Null-Island [0, 0]), and non-negative finite weights.
 *   - Assemble the canonical ComparisonDossier snapshot (capped at 4 items).
 *   - Score and rank candidate parcels deterministically via MCDA weights.
 *   - Preserve COCT_DMS_2015_STATUTORY_DISCLAIMER in JSON and text outputs.
 *   - Return structured JSON, concise advisory text, and Tier-0 EvidenceItem.
 *
 * ARCHITECTURE ROLE:
 *   Registered as 'parcel_mcda_compare' in src/agent-core/tools/registry.ts
 *   for LLM-planned and deterministic deal-underwriting workflows.
 *
 * KEY ELEMENTS:
 *   - ParcelMcdaCompareInput / ParcelMcdaCompareOutput
 *   - parcelMcdaCompareTool: CapeWiseTool implementation
 *
 * DEPENDENCIES:
 *   - ../types (CapeWiseTool, ToolResult, AgentToolContext, EvidenceItem)
 *   - ../../services/comparisonDossierService (assembleComparisonDossier, scoreComparisonDossierEntries, DEFAULT_SCENARIO_WEIGHTS)
 *   - ../../utils/coordinateGuards (assertValidLngLat, NULL_ISLAND_EPSILON_EXACT)
 *
 * DATA FLOW:
 *   Input:
 *     items: DossierSourceItem[], optional hydratedEntries, weights, generatedAt
 *   Output:
 *     ToolResult with ParcelMcdaCompareOutput JSON + Tier-0 EvidenceItem
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Created as part of the Tier-0 underwriting adapter pack;
 *     unified hydratedEntries, weight guards, Null-Island checks, and disclaimer.
 *
 * AI AGENT NOTES:
 *   - Pure server-side Tier-0 computation (costEstimateCent: 0, egress: []).
 *   - Never invokes browser export helpers or suitabilityDossierService.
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
  type ComparisonDossierEntry,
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
  hydratedEntries?: Record<string, ComparisonDossierEntry>;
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
    'Assemble a multi-parcel comparison dossier (up to 4 candidates) and rank parcels deterministically by weighted MCDA criteria (extent, affordability, evidence) (Tier-0, egress-free).',
  inputSchema: {
    type: 'object',
    properties: {
      items: {
        type: 'array',
        items: { type: 'object' },
        minItems: 2,
        description:
          'Candidate parcel items (at least 2; capped at 4) with id, type, title, and scalar parcel data (extentM2, valuationZar, zoning).',
      },
      hydratedEntries: {
        type: 'object',
        description:
          'Optional map of pre-hydrated ComparisonDossierEntry records keyed by item id.',
      },
      weights: {
        type: 'object',
        properties: {
          extent: { type: 'number', minimum: 0 },
          affordability: { type: 'number', minimum: 0 },
          evidence: { type: 'number', minimum: 0 },
        },
        description:
          'Optional MCDA weights (defaults to extent: 4, affordability: 3, evidence: 3).',
      },
      generatedAt: {
        type: 'string',
        description: 'Optional ISO timestamp override for deterministic dossier snapshots.',
      },
    },
    required: ['items'],
  },
  tier: 'analytics',
  costEstimateCent: 0,
  requiresAuth: true,
  egress: [],
  handler: (input: ParcelMcdaCompareInput, ctx: AgentToolContext): ToolResult => {
    if (!Array.isArray(input?.items) || input.items.length < 2) {
      throw new Error('items must contain at least 2 candidate parcels to compare');
    }

    const weights: ScenarioWeights = {
      extent: input.weights?.extent ?? DEFAULT_SCENARIO_WEIGHTS.extent,
      affordability:
        input.weights?.affordability ?? DEFAULT_SCENARIO_WEIGHTS.affordability,
      evidence: input.weights?.evidence ?? DEFAULT_SCENARIO_WEIGHTS.evidence,
    };

    for (const [key, val] of Object.entries(weights)) {
      if (!Number.isFinite(val) || val < 0) {
        throw new Error(`weights.${key} must be a non-negative finite number`);
      }
    }
    if (weights.extent + weights.affordability + weights.evidence <= 0) {
      throw new Error('At least one MCDA weight must be greater than zero');
    }

    const normalizedItems: DossierSourceItem[] = input.items.map((item, idx) => ({
      id: item?.id || `candidate-${idx + 1}`,
      type: item?.type || 'parcel',
      title: item?.title || item?.id || `Candidate ${idx + 1}`,
      subtitle: item?.subtitle,
      projectId: item?.projectId ?? null,
      notes: item?.notes,
      data: item?.data,
    }));

    for (const item of normalizedItems) {
      validateItemCoordinates(item);
    }

    const dossier = assembleComparisonDossier(
      normalizedItems,
      input.hydratedEntries ?? {},
      weights,
      input.generatedAt
    );
    const scores = scoreComparisonDossierEntries(dossier.entries, weights);

    const output: ParcelMcdaCompareOutput = {
      dossier: {
        ...dossier,
        scores,
      },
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
        `Ranked ${scores.length} candidate parcel(s) using MCDA weights (extent=${weights.extent}, affordability=${weights.affordability}, evidence=${weights.evidence}).`,
        top
          ? `Top-ranked candidate: #${top.rank} ${top.label} (score ${top.total ?? 'n/a'}/100).`
          : 'No candidate scores produced.',
      ],
    };

    return {
      content: [
        { type: 'json', data: output },
        {
          type: 'text',
          text: top
            ? `Ranked ${scores.length} parcels by MCDA score: #1 ${top.label} (${top.total ?? 'n/a'}/100). ${dossier.statutoryDisclaimer}`
            : `Compared ${scores.length} candidate parcels. ${dossier.statutoryDisclaimer}`,
        },
      ],
      evidence: [evidence],
    };
  },
};
