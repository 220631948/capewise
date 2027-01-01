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
 *   - 2026-12-30: Added additive $step adapters accepting cct_parcels normalized
 *     parcels, raw GeoJSON features, and parcelSource objects alongside direct
 *     DossierSourceItem arrays.
 *
 * AI AGENT NOTES:
 *   - Pure server-side Tier-0 computation (costEstimateCent: 0, egress: []).
 *   - Never invokes browser export helpers or suitabilityDossierService.
 * ============================================================
 */

import area from '@turf/area';
import type { Feature } from 'geojson';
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

export interface ParcelMcdaParcelSource {
  parcels?: unknown[];
  features?: unknown[];
}

export interface ParcelMcdaCompareInput {
  items?: Array<DossierSourceItem | Feature | Record<string, unknown>>;
  parcelSource?: ParcelMcdaParcelSource | null;
  hydratedEntries?: Record<string, ComparisonDossierEntry>;
  weights?: Partial<ScenarioWeights>;
}

function adaptCandidateToDossierItem(
  rawItem: unknown,
  idx: number
): DossierSourceItem {
  if (!rawItem || typeof rawItem !== 'object') {
    return {
      id: `candidate-${idx + 1}`,
      type: 'parcel',
      title: `Candidate ${idx + 1}`,
      projectId: null,
    };
  }

  const record = rawItem as Record<string, unknown>;

  // Case 1: Raw GeoJSON Feature (e.g. from cct_parcels.features)
  if (record.type === 'Feature') {
    const feature = rawItem as Feature;
    const props = (feature.properties ?? {}) as Record<string, unknown>;
    const rawId = props.SL_LAND_PRCL_KEY ?? props.SG26_CODE ?? props.PRTY_NMBR;
    const id =
      rawId !== undefined && rawId !== null && String(rawId).trim()
        ? String(rawId).trim()
        : `candidate-${idx + 1}`;
    const erfNumber =
      props.PRTY_NMBR !== undefined && props.PRTY_NMBR !== null && String(props.PRTY_NMBR).trim()
        ? String(props.PRTY_NMBR).trim()
        : undefined;
    const suburb =
      props.OFC_SBRB_NAME !== undefined &&
      props.OFC_SBRB_NAME !== null &&
      String(props.OFC_SBRB_NAME).trim()
        ? String(props.OFC_SBRB_NAME).trim()
        : undefined;
    const zoningCode =
      typeof props.ZONING === 'string' &&
      props.ZONING.trim() &&
      props.ZONING.trim().toLowerCase() !== 'unknown'
        ? props.ZONING.trim()
        : undefined;
    const rawArea = props.areaSqm ?? props.Shape__Area ?? props.AREA;
    let extentM2 =
      typeof rawArea === 'number'
        ? rawArea
        : typeof rawArea === 'string'
          ? Number(rawArea)
          : NaN;
    if (
      (!Number.isFinite(extentM2) || extentM2 <= 0) &&
      feature.geometry &&
      (feature.geometry.type === 'Polygon' || feature.geometry.type === 'MultiPolygon')
    ) {
      try {
        extentM2 = Math.round(area(feature));
      } catch {
        extentM2 = NaN;
      }
    }
    const title = erfNumber
      ? `Erf ${erfNumber}${suburb ? ` ${suburb}` : ''}`
      : `Candidate ${idx + 1}`;
    return {
      id,
      type: 'parcel',
      title,
      projectId: null,
      data: {
        ...(erfNumber ? { erfNumber } : {}),
        ...(suburb ? { suburb } : {}),
        municipality: 'City of Cape Town',
        ...(Number.isFinite(extentM2) && extentM2 > 0 ? { extentM2: Math.round(extentM2) } : {}),
        ...(zoningCode ? { zoningCode } : {}),
      },
    };
  }

  // Case 2: CctNormalizedParcel object (e.g. from cct_parcels.parcels)
  if ('erfNumber' in record && !('title' in record)) {
    const id =
      typeof record.id === 'string' && record.id.trim()
        ? record.id.trim()
        : `candidate-${idx + 1}`;
    const erfNumber =
      typeof record.erfNumber === 'string' && record.erfNumber.trim()
        ? record.erfNumber.trim()
        : undefined;
    const suburb =
      typeof record.suburb === 'string' && record.suburb.trim()
        ? record.suburb.trim()
        : undefined;
    const address =
      typeof record.address === 'string' && record.address.trim()
        ? record.address.trim()
        : undefined;
    const municipality =
      typeof record.municipality === 'string' && record.municipality.trim()
        ? record.municipality.trim()
        : 'City of Cape Town';
    const areaSqm =
      typeof record.areaSqm === 'number' && Number.isFinite(record.areaSqm) && record.areaSqm > 0
        ? Math.round(record.areaSqm)
        : undefined;
    const zoningCode =
      typeof record.currentZoning === 'string' &&
      record.currentZoning.trim() &&
      record.currentZoning.trim().toLowerCase() !== 'unknown'
        ? record.currentZoning.trim()
        : undefined;
    const title = erfNumber
      ? `Erf ${erfNumber}${suburb ? ` ${suburb}` : ''}`
      : address || `Candidate ${idx + 1}`;
    return {
      id,
      type: 'parcel',
      title,
      ...(address ? { subtitle: address } : {}),
      projectId: null,
      data: {
        ...(erfNumber ? { erfNumber } : {}),
        ...(suburb ? { suburb } : {}),
        ...(address ? { address } : {}),
        municipality,
        ...(areaSqm !== undefined ? { extentM2: areaSqm } : {}),
        ...(zoningCode ? { zoningCode } : {}),
      },
    };
  }

  // Case 3: Direct DossierSourceItem
  const item = rawItem as Partial<DossierSourceItem>;
  return {
    id: item.id || `candidate-${idx + 1}`,
    type: item.type || 'parcel',
    title: item.title || item.id || `Candidate ${idx + 1}`,
    subtitle: item.subtitle,
    projectId: item.projectId ?? null,
    notes: item.notes,
    data: item.data,
  };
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
          'Candidate parcel items (at least 2; capped at 4): DossierSourceItem records, CctNormalizedParcel records, or GeoJSON Features (e.g. from cct_parcels via $step).',
      },
      parcelSource: {
        type: 'object',
        description:
          'Optional $step output object from cct_parcels containing parcels or features.',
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
  },
  tier: 'analytics',
  costEstimateCent: 0,
  requiresAuth: true,
  egress: [],
  handler: (input: ParcelMcdaCompareInput, ctx: AgentToolContext): ToolResult => {
    const rawItems: unknown[] = Array.isArray(input?.items)
      ? input.items
      : Array.isArray(input?.parcelSource?.parcels)
        ? input.parcelSource.parcels
        : Array.isArray(input?.parcelSource?.features)
          ? input.parcelSource.features
          : [];

    if (rawItems.length < 2) {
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

    const normalizedItems: DossierSourceItem[] = rawItems.map((item, idx) =>
      adaptCandidateToDossierItem(item, idx)
    );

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
