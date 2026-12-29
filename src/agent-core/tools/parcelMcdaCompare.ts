/**
 * ============================================================
 * FILE: src/agent-core/tools/parcelMcdaCompare.ts
 * PURPOSE:
 *   Thin server-side agent-core adapter for multi-parcel MCDA comparison
 *   and ranking. Delegates to assembleComparisonDossier and
 *   scoreComparisonDossierEntries in src/services/comparisonDossierService.ts
 *   and emits a Tier-0 computed EvidenceItem with zero external egress.
 *
 * RESPONSIBILITIES:
 *   - Validate candidate items (>= 2) and non-negative finite MCDA weights.
 *   - Assemble the canonical ComparisonDossier snapshot (capped at 4 items).
 *   - Score and rank candidate parcels deterministically via MCDA weights.
 *   - Return structured JSON, concise advisory text, and Tier-0 EvidenceItem.
 *
 * ARCHITECTURE ROLE:
 *   Registered as 'parcel_mcda_compare' in src/agent-core/tools/registry.ts
 *   for LLM-planned deal-underwriting workflows.
 *
 * KEY ELEMENTS:
 *   - ParcelMcdaCompareInput / ParcelMcdaCompareOutput
 *   - parcelMcdaCompareTool: CapeWiseTool implementation
 *
 * DEPENDENCIES:
 *   - ../types (CapeWiseTool, ToolResult, AgentToolContext, EvidenceItem)
 *   - ../../services/comparisonDossierService (assembleComparisonDossier, scoreComparisonDossierEntries, DEFAULT_SCENARIO_WEIGHTS)
 *
 * DATA FLOW:
 *   Input:
 *     items: DossierSourceItem[], optional hydratedEntries and weights
 *   Output:
 *     ToolResult with ParcelMcdaCompareOutput JSON + Tier-0 EvidenceItem
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Created as part of the thin underwriting adapter pack.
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

export interface ParcelMcdaCompareInput {
  items: DossierSourceItem[];
  hydratedEntries?: Record<string, ComparisonDossierEntry>;
  weights?: Partial<ScenarioWeights>;
}

export interface ParcelMcdaCompareOutput {
  dossier: ComparisonDossier;
  scores: ScenarioScore[];
}

export const parcelMcdaCompareTool: CapeWiseTool<ParcelMcdaCompareInput> = {
  name: 'parcel_mcda_compare',
  description:
    'Assemble a multi-parcel comparison dossier (up to 4 candidates) and rank parcels deterministically by weighted MCDA criteria (extent, affordability, evidence).',
  inputSchema: {
    type: 'object',
    properties: {
      items: {
        type: 'array',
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

    const dossier = assembleComparisonDossier(
      normalizedItems,
      input.hydratedEntries ?? {},
      weights
    );
    const scores = scoreComparisonDossierEntries(dossier.entries, weights);

    const output: ParcelMcdaCompareOutput = {
      dossier: {
        ...dossier,
        scores,
      },
      scores,
    };

    const top = scores[0];
    const evidence: EvidenceItem = {
      id: `${ctx.traceId}:parcel_mcda_compare`,
      source: 'computed',
      sourceUrl: '',
      toolName: 'parcel_mcda_compare',
      capturedAt: new Date().toISOString(),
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
            ? `Ranked ${scores.length} parcels by MCDA score: #1 ${top.label} (${top.total ?? 'n/a'}/100).`
            : `Compared ${scores.length} candidate parcels.`,
        },
      ],
      evidence: [evidence],
    };
  },
};
