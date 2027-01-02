/**
 * ============================================================
 * FILE: src/components/agent/AgentToolCardRegistry.tsx
 * PURPOSE:
 *   Typed client registry mapping registered agent-core tool names and
 *   runtime payload type guards to structured semantic-token summary
 *   cards rendered inside UnifiedIntelligenceRail.
 *
 * RESPONSIBILITIES:
 *   - Register coct_municipal_rates alongside the four underwriting tools
 *     (valuation_estimate, site_assembly_evaluate, parcel_mcda_compare,
 *     tax_udz_simulator) and three due-diligence tools (flood_risk,
 *     grid_capacity, development_pipeline)
 *   - Provide runtime type guards for every registered tool payload
 *   - Extract typed card entries from ToolResult content blocks
 *   - Deduplicate card entries across step_complete and done events by
 *     stepId and payload index
 *   - Dispatch rendering to the matched card component
 *
 * ARCHITECTURE ROLE:
 *   Single presentation registry consumed by UnifiedIntelligenceRail.tsx.
 *
 * KEY ELEMENTS:
 *   - RegisteredCardToolName
 *   - AgentToolCardEntry
 *   - AGENT_TOOL_CARD_REGISTRY
 *   - Type guards: isValuationEstimateOutput, isSiteAssemblyEvaluateOutput,
 *     isParcelMcdaCompareOutput, isTaxUdzSimulatorPayload, isFloodRiskOutput,
 *     isGridCapacityResult, isDevelopmentPipelineResult
 *   - extractToolCardsFromContent, mergeToolCards, AgentToolCardRenderer
 *
 * DEPENDENCIES:
 *   - react
 *   - @/agent-core/types (ToolResult)
 *   - @/agent-core/tools/coctMunicipalRates (isCoctMunicipalRatesPayload, CoctMunicipalRatesPayload)
 *   - @/agent-core/tools/valuationEstimate (ValuationEstimateOutput)
 *   - @/agent-core/tools/siteAssemblyEvaluate (SiteAssemblyEvaluateOutput)
 *   - @/agent-core/tools/parcelMcdaCompare (ParcelMcdaCompareOutput)
 *   - @/agent-core/tools/floodRisk (FloodRiskOutput)
 *   - @/types/gridCapacity (GridCapacityResult)
 *   - @/types/developmentPipeline (DevelopmentPipelineResult)
 *   - @/components/agent/MunicipalRatesCard
 *   - @/components/agent/cards/*
 *
 * DATA FLOW:
 *   Input: stepId, toolName, ToolResult.content
 *   Output: Deduplicated AgentToolCardEntry[] rendered via AgentToolCardRenderer
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Added generic_fallback card entry and GenericToolFallbackCard
 *     dispatch so all 31 registered tools render structured summary cards while
 *     keeping the 8 typed guards as highest priority.
 *   - 2026-12-31: Initial creation registering 8 typed agent tool cards.
 *
 * AI AGENT NOTES:
 *   - Never mutate backend ToolResult schemas; keep all payload checks defensive.
 * ============================================================
 */

import React from 'react';
import type { ToolResult } from '@/agent-core/types';
import {
  isCoctMunicipalRatesPayload,
  type CoctMunicipalRatesPayload,
} from '@/agent-core/tools/coctMunicipalRates';
import type { ValuationEstimateOutput } from '@/agent-core/tools/valuationEstimate';
import type { SiteAssemblyEvaluateOutput } from '@/agent-core/tools/siteAssemblyEvaluate';
import type { ParcelMcdaCompareOutput } from '@/agent-core/tools/parcelMcdaCompare';
import type { FloodRiskOutput } from '@/agent-core/tools/floodRisk';
import type { GridCapacityResult } from '@/types/gridCapacity';
import type { DevelopmentPipelineResult } from '@/types/developmentPipeline';
import { MunicipalRatesCard } from '@/components/agent/MunicipalRatesCard';
import { ValuationEstimateCard } from '@/components/agent/cards/ValuationEstimateCard';
import { SiteAssemblyCard } from '@/components/agent/cards/SiteAssemblyCard';
import { ParcelMcdaCard } from '@/components/agent/cards/ParcelMcdaCard';
import {
  TaxUdzCard,
  type TaxUdzSimulatorPayload,
} from '@/components/agent/cards/TaxUdzCard';
import { FloodRiskCard } from '@/components/agent/cards/FloodRiskCard';
import { AgentGridCapacityCard } from '@/components/agent/cards/AgentGridCapacityCard';
import { AgentDevelopmentPipelineCard } from '@/components/agent/cards/AgentDevelopmentPipelineCard';
import { GenericToolFallbackCard } from '@/components/agent/cards/GenericToolFallbackCard';

export type RegisteredCardToolName =
  | 'coct_municipal_rates'
  | 'valuation_estimate'
  | 'site_assembly_evaluate'
  | 'parcel_mcda_compare'
  | 'tax_udz_simulator'
  | 'flood_risk'
  | 'grid_capacity'
  | 'development_pipeline';

export type AgentToolCardEntry =
  | {
      key: string;
      stepId: string;
      payloadIndex: number;
      toolName: 'coct_municipal_rates';
      payload: CoctMunicipalRatesPayload;
    }
  | {
      key: string;
      stepId: string;
      payloadIndex: number;
      toolName: 'valuation_estimate';
      payload: ValuationEstimateOutput;
    }
  | {
      key: string;
      stepId: string;
      payloadIndex: number;
      toolName: 'site_assembly_evaluate';
      payload: SiteAssemblyEvaluateOutput;
    }
  | {
      key: string;
      stepId: string;
      payloadIndex: number;
      toolName: 'parcel_mcda_compare';
      payload: ParcelMcdaCompareOutput;
    }
  | {
      key: string;
      stepId: string;
      payloadIndex: number;
      toolName: 'tax_udz_simulator';
      payload: TaxUdzSimulatorPayload;
    }
  | {
      key: string;
      stepId: string;
      payloadIndex: number;
      toolName: 'flood_risk';
      payload: FloodRiskOutput;
    }
  | {
      key: string;
      stepId: string;
      payloadIndex: number;
      toolName: 'grid_capacity';
      payload: GridCapacityResult;
    }
  | {
      key: string;
      stepId: string;
      payloadIndex: number;
      toolName: 'development_pipeline';
      payload: DevelopmentPipelineResult;
    }
  | {
      key: string;
      stepId: string;
      payloadIndex: number;
      toolName: 'generic_fallback';
      sourceToolName: string;
      payload: Record<string, unknown>;
    };

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

const FLOOD_VERDICTS = new Set([
  'HAZARD_INTERSECTS',
  'BUFFER_PROXIMITY',
  'NO_MAPPED_INTERSECTION',
  'UNKNOWN',
]);

const GRID_TIERS = new Set([
  'TIER_1_OFFICIAL_GRID_CAPACITY',
  'NO_MAPPED_CAPACITY_ZONE',
  'UPSTREAM_UNAVAILABLE',
]);

const PIPELINE_TIERS = new Set([
  'TIER_1_OFFICIAL_REGISTER',
  'NO_ACTIVE_CASES_RECORDED',
  'UPSTREAM_UNAVAILABLE',
]);

export function isValuationEstimateOutput(
  value: unknown
): value is ValuationEstimateOutput {
  if (!isRecord(value)) return false;
  if (value.status !== 'estimated' && value.status !== 'needs_market_value') {
    return false;
  }
  if (!isRecord(value.valuation) || typeof value.valuation.valuationMethod !== 'string') {
    return false;
  }
  if (
    !isRecord(value.comparableAnalysis) ||
    typeof value.comparableAnalysis.totalAvailable !== 'number' ||
    typeof value.comparableAnalysis.filteredCount !== 'number'
  ) {
    return false;
  }
  return true;
}

export function isSiteAssemblyEvaluateOutput(
  value: unknown
): value is SiteAssemblyEvaluateOutput {
  if (!isRecord(value)) return false;
  if (
    typeof value.parcelCount !== 'number' ||
    typeof value.combinedAreaSqm !== 'number' ||
    typeof value.combinedPerimeterMeters !== 'number'
  ) {
    return false;
  }
  if (
    !isRecord(value.asIsScenario) ||
    typeof value.asIsScenario.zoningCode !== 'string' ||
    !isRecord(value.proposedScenario) ||
    typeof value.proposedScenario.zoningCode !== 'string' ||
    !isRecord(value.comparison) ||
    typeof value.comparison.glaDeltaSqm !== 'number'
  ) {
    return false;
  }
  return true;
}

export function isParcelMcdaCompareOutput(
  value: unknown
): value is ParcelMcdaCompareOutput {
  if (!isRecord(value)) return false;
  if (!Array.isArray(value.scores) || !isRecord(value.dossier)) return false;
  if (!Array.isArray(value.dossier.entries) || !isRecord(value.dossier.weights)) {
    return false;
  }
  return (
    typeof value.dossier.weights.extent === 'number' &&
    typeof value.dossier.weights.affordability === 'number' &&
    typeof value.dossier.weights.evidence === 'number'
  );
}

export function isTaxUdzSimulatorPayload(
  value: unknown
): value is TaxUdzSimulatorPayload {
  if (!isRecord(value)) return false;
  if (!isRecord(value.amortization)) return false;
  const amort = value.amortization;
  if (
    typeof amort.projectType !== 'string' ||
    typeof amort.totalQualifyingCapexZar !== 'number' ||
    typeof amort.totalTaxSavingsZar !== 'number' ||
    typeof amort.npvTaxSavingsZar !== 'number' ||
    !Array.isArray(amort.annualSchedule)
  ) {
    return false;
  }
  if (
    value.eligibility !== null &&
    (!isRecord(value.eligibility) || typeof value.eligibility.isEligible !== 'boolean')
  ) {
    return false;
  }
  return true;
}

export function isFloodRiskOutput(value: unknown): value is FloodRiskOutput {
  if (!isRecord(value)) return false;
  if (typeof value.verdict !== 'string' || !FLOOD_VERDICTS.has(value.verdict)) {
    return false;
  }
  return (
    typeof value.floodVulnerabilityIndex === 'string' &&
    typeof value.nearestDistanceMeters === 'number' &&
    Array.isArray(value.allHazards) &&
    typeof value.statutoryNotice === 'string' &&
    Array.isArray(value.citations) &&
    Array.isArray(value.recommendations)
  );
}

export function isGridCapacityResult(
  value: unknown
): value is GridCapacityResult {
  if (!isRecord(value)) return false;
  if (typeof value.evidenceTier !== 'string' || !GRID_TIERS.has(value.evidenceTier)) {
    return false;
  }
  return (
    Array.isArray(value.transmissionZones) &&
    Array.isArray(value.distributionZones) &&
    typeof value.statutoryNotice === 'string' &&
    isRecord(value.provenance) &&
    value.provenance.datasetId === 'DATA-032'
  );
}

export function isDevelopmentPipelineResult(
  value: unknown
): value is DevelopmentPipelineResult {
  if (!isRecord(value)) return false;
  if (
    typeof value.evidenceTier !== 'string' ||
    !PIPELINE_TIERS.has(value.evidenceTier)
  ) {
    return false;
  }
  return (
    typeof value.radiusMeters === 'number' &&
    isRecord(value.summary) &&
    typeof value.summary.parcelBdmCount === 'number' &&
    typeof value.summary.nearbyBdmCount === 'number' &&
    typeof value.statutoryNotice === 'string' &&
    isRecord(value.provenance) &&
    value.provenance.datasetId === 'DATA-031'
  );
}

interface ToolCardRegistration<TName extends RegisteredCardToolName = RegisteredCardToolName> {
  toolName: TName;
  guard: (value: unknown) => boolean;
}

export const AGENT_TOOL_CARD_REGISTRY: ReadonlyArray<ToolCardRegistration> = [
  { toolName: 'coct_municipal_rates', guard: isCoctMunicipalRatesPayload },
  { toolName: 'valuation_estimate', guard: isValuationEstimateOutput },
  { toolName: 'site_assembly_evaluate', guard: isSiteAssemblyEvaluateOutput },
  { toolName: 'parcel_mcda_compare', guard: isParcelMcdaCompareOutput },
  { toolName: 'tax_udz_simulator', guard: isTaxUdzSimulatorPayload },
  { toolName: 'flood_risk', guard: isFloodRiskOutput },
  { toolName: 'grid_capacity', guard: isGridCapacityResult },
  { toolName: 'development_pipeline', guard: isDevelopmentPipelineResult },
];

function buildTypedCardEntry(
  stepId: string,
  payloadIndex: number,
  toolName: RegisteredCardToolName,
  data: unknown
): AgentToolCardEntry | null {
  const key = `${stepId}:${payloadIndex}`;
  switch (toolName) {
    case 'coct_municipal_rates':
      return isCoctMunicipalRatesPayload(data)
        ? { key, stepId, payloadIndex, toolName, payload: data }
        : null;
    case 'valuation_estimate':
      return isValuationEstimateOutput(data)
        ? { key, stepId, payloadIndex, toolName, payload: data }
        : null;
    case 'site_assembly_evaluate':
      return isSiteAssemblyEvaluateOutput(data)
        ? { key, stepId, payloadIndex, toolName, payload: data }
        : null;
    case 'parcel_mcda_compare':
      return isParcelMcdaCompareOutput(data)
        ? { key, stepId, payloadIndex, toolName, payload: data }
        : null;
    case 'tax_udz_simulator':
      return isTaxUdzSimulatorPayload(data)
        ? { key, stepId, payloadIndex, toolName, payload: data }
        : null;
    case 'flood_risk':
      return isFloodRiskOutput(data)
        ? { key, stepId, payloadIndex, toolName, payload: data }
        : null;
    case 'grid_capacity':
      return isGridCapacityResult(data)
        ? { key, stepId, payloadIndex, toolName, payload: data }
        : null;
    case 'development_pipeline':
      return isDevelopmentPipelineResult(data)
        ? { key, stepId, payloadIndex, toolName, payload: data }
        : null;
  }
}

/**
 * Extracts typed card entries from a ToolResult.content array.
 * Checks the declared toolName first and falls back to scanning registered
 * guards so payloads remain resilient to tool aliasing.
 */
export function extractToolCardsFromContent(
  stepId: string,
  toolName: string,
  content: ToolResult['content'] | undefined
): AgentToolCardEntry[] {
  if (!Array.isArray(content) || content.length === 0) return [];

  const entries: AgentToolCardEntry[] = [];
  const declaredRegistration = AGENT_TOOL_CARD_REGISTRY.find(
    (reg) => reg.toolName === toolName
  );

  for (let idx = 0; idx < content.length; idx++) {
    const block = content[idx];
    if (block.type !== 'json' || !block.data || typeof block.data !== 'object') {
      continue;
    }

    if (declaredRegistration) {
      const matched = buildTypedCardEntry(
        stepId,
        idx,
        declaredRegistration.toolName,
        block.data
      );
      if (matched) {
        entries.push(matched);
        continue;
      }
    }

    let matchedTyped = false;
    for (const reg of AGENT_TOOL_CARD_REGISTRY) {
      if (reg.toolName === declaredRegistration?.toolName) continue;
      const matched = buildTypedCardEntry(stepId, idx, reg.toolName, block.data);
      if (matched) {
        entries.push(matched);
        matchedTyped = true;
        break;
      }
    }

    if (!matchedTyped) {
      const normalizedPayload: Record<string, unknown> = Array.isArray(block.data)
        ? { count: block.data.length, items: block.data }
        : (block.data as Record<string, unknown>);
      if (Object.keys(normalizedPayload).length > 0) {
        entries.push({
          key: `${stepId}:${idx}`,
          stepId,
          payloadIndex: idx,
          toolName: 'generic_fallback',
          sourceToolName: toolName || 'unknown_tool',
          payload: normalizedPayload,
        });
      }
    }
  }

  return entries;
}

/**
 * Merges incoming card entries into existing state, deduplicating by
 * stepId + payloadIndex (entry.key) while preserving insertion order.
 */
export function mergeToolCards(
  existing: AgentToolCardEntry[],
  incoming: AgentToolCardEntry[]
): AgentToolCardEntry[] {
  if (incoming.length === 0) return existing;
  const seen = new Set(existing.map((item) => item.key));
  const merged = [...existing];
  let changed = false;

  for (const item of incoming) {
    if (!seen.has(item.key)) {
      seen.add(item.key);
      merged.push(item);
      changed = true;
    }
  }

  return changed ? merged : existing;
}

export interface AgentToolCardRendererProps {
  entry: AgentToolCardEntry;
  className?: string;
}

export const AgentToolCardRenderer: React.FC<AgentToolCardRendererProps> = ({
  entry,
  className,
}) => {
  switch (entry.toolName) {
    case 'coct_municipal_rates':
      return <MunicipalRatesCard payload={entry.payload} className={className} />;
    case 'valuation_estimate':
      return <ValuationEstimateCard payload={entry.payload} className={className} />;
    case 'site_assembly_evaluate':
      return <SiteAssemblyCard payload={entry.payload} className={className} />;
    case 'parcel_mcda_compare':
      return <ParcelMcdaCard payload={entry.payload} className={className} />;
    case 'tax_udz_simulator':
      return <TaxUdzCard payload={entry.payload} className={className} />;
    case 'flood_risk':
      return <FloodRiskCard payload={entry.payload} className={className} />;
    case 'grid_capacity':
      return <AgentGridCapacityCard payload={entry.payload} className={className} />;
    case 'development_pipeline':
      return (
        <AgentDevelopmentPipelineCard payload={entry.payload} className={className} />
      );
    case 'generic_fallback':
      return (
        <GenericToolFallbackCard
          sourceToolName={entry.sourceToolName}
          payload={entry.payload}
          className={className}
        />
      );
  }
};
