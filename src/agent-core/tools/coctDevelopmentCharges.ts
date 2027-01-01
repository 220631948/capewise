/**
 * ============================================================
 * FILE: src/agent-core/tools/coctDevelopmentCharges.ts
 * PURPOSE:
 *   Zero-egress Tier-0 agent-core adapter for City of Cape Town (CoCT)
 *   six-service Development Charges (DC) estimation under Municipal
 *   Planning By-Law (MPBL) Item 139. Delegates deterministically to
 *   DevelopmentChargesService.estimate and inferDcLandUseFromZoning.
 *
 * RESPONSIBILITIES:
 *   - Infer DcLandUseCategory from optional zoningCode (string or $step ref)
 *     via inferDcLandUseFromZoning when landUseCategory is omitted.
 *   - Compute itemized six-service ZAR charges (roads, stormwater, water,
 *     sewerage, solid waste, public transport/community) via
 *     DevelopmentChargesService.estimate.
 *   - Preserve COCT_DC_TARIFF_META statutory advisory disclaimers in JSON,
 *     prose summary, and Tier-0 EvidenceItem assertions.
 *
 * ARCHITECTURE ROLE:
 *   Registered in src/agent-core/tools/registry.ts as 'coct_development_charges'.
 *   Consumed by deterministicPlanner and hybrid/LLM planners.
 *
 * KEY ELEMENTS:
 *   - CoctDevelopmentChargesInput
 *   - CoctDevelopmentChargesPayload
 *   - coctDevelopmentChargesTool
 *
 * DEPENDENCIES:
 *   - ../types (AgentToolContext, CapeWiseTool, EvidenceItem, ToolResult)
 *   - ../../services/planning/DevelopmentChargesService
 *   - ../../types/planning (DcLandUseCategory, DevelopmentChargesEstimate)
 *
 * DATA FLOW:
 *   Input:
 *     landUseCategory?, zoningCode?, baselineUnits?, proposedUnits?,
 *     baselineCommercialFloorAreaM2?, proposedCommercialFloorAreaM2?,
 *     ssruOrAffordableExemption?
 *   Output:
 *     ToolResult with CoctDevelopmentChargesPayload JSON, advisory prose,
 *     and Tier-0 EvidenceItem[].
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Created Tier-0 zero-egress adapter for DevelopmentChargesService.
 *
 * AI AGENT NOTES:
 *   - Pure deterministic Tier-0 tool (costEstimateCent: 0, egress: []).
 *   - Always preserve COCT_DC_TARIFF_META.disclaimer; never imply municipal approval.
 * ============================================================
 */

import type {
  AgentToolContext,
  CapeWiseTool,
  EvidenceItem,
  ToolResult,
} from '../types';
import {
  COCT_DC_TARIFF_META,
  DevelopmentChargesService,
  VALID_DC_LAND_USE_CATEGORIES,
  inferDcLandUseFromZoning,
} from '../../services/planning/DevelopmentChargesService';
import type {
  DcLandUseCategory,
  DevelopmentChargesEstimate,
} from '../../types/planning';

export interface CoctDevelopmentChargesInput {
  landUseCategory?: DcLandUseCategory;
  zoningCode?: string | { zoneCode?: unknown; CODE?: unknown; ZONING_CODE?: unknown } | null;
  baselineUnits?: number;
  proposedUnits?: number;
  baselineCommercialFloorAreaM2?: number;
  proposedCommercialFloorAreaM2?: number;
  ssruOrAffordableExemption?: boolean;
}

export interface CoctDevelopmentChargesPayload {
  kind: 'coct_development_charges';
  landUseCategory: DcLandUseCategory;
  landUseSource: 'explicit' | 'zoning_inferred' | 'default';
  zoningCode: string | null;
  estimate: DevelopmentChargesEstimate;
  statutoryReference: string;
  disclaimer: string;
}

const COCT_DC_SOURCE_URL =
  'https://www.capetown.gov.za/Work%20and%20business/Planning-and-building/Development-management/Development-charges';

function normalizeZoningCode(
  raw: CoctDevelopmentChargesInput['zoningCode']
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

function formatZar(amount: number): string {
  return `R ${Math.round(amount).toLocaleString('en-US')}`;
}

export const coctDevelopmentChargesTool: CapeWiseTool<CoctDevelopmentChargesInput> = {
  name: 'coct_development_charges',
  description:
    'Estimate City of Cape Town six-service Development Charges (MPBL Item 139) for net additional residential units and/or non-residential GLA, with optional DMS zoning inference and SSRU/affordable housing exemption.',
  tier: 'planning',
  costEstimateCent: 0,
  requiresAuth: true,
  egress: [],
  inputSchema: {
    type: 'object',
    properties: {
      landUseCategory: {
        type: 'string',
        enum: [...VALID_DC_LAND_USE_CATEGORIES],
        description:
          'Explicit CoCT Development Charges land-use category. Overrides zoningCode inference when provided.',
      },
      zoningCode: {
        type: 'string',
        description:
          'Optional CoCT DMS zoning code (e.g. SR1, GR2, GB1, MU2, GI1) or $step reference from cct_zoning.',
      },
      baselineUnits: {
        type: 'number',
        minimum: 0,
        description: 'Existing residential dwelling units on the parcel (defaults to 0).',
      },
      proposedUnits: {
        type: 'number',
        minimum: 0,
        description: 'Proposed total residential dwelling units.',
      },
      baselineCommercialFloorAreaM2: {
        type: 'number',
        minimum: 0,
        description: 'Existing non-residential gross leasable area in m² (defaults to 0).',
      },
      proposedCommercialFloorAreaM2: {
        type: 'number',
        minimum: 0,
        description: 'Proposed total non-residential gross leasable area in m².',
      },
      ssruOrAffordableExemption: {
        type: 'boolean',
        description: 'Apply SSRU / affordable housing exemption rebate to qualifying residential units.',
      },
    },
  },
  handler: (rawInput: CoctDevelopmentChargesInput, ctx: AgentToolContext): ToolResult => {
    const input = rawInput ?? {};
    const zoningCode = normalizeZoningCode(input.zoningCode);

    let landUseCategory: DcLandUseCategory = 'general_residential';
    let landUseSource: CoctDevelopmentChargesPayload['landUseSource'] = 'default';

    if (
      typeof input.landUseCategory === 'string' &&
      VALID_DC_LAND_USE_CATEGORIES.includes(input.landUseCategory)
    ) {
      landUseCategory = input.landUseCategory;
      landUseSource = 'explicit';
    } else if (zoningCode) {
      landUseCategory = inferDcLandUseFromZoning(zoningCode);
      landUseSource = 'zoning_inferred';
    }

    const estimate = DevelopmentChargesService.estimate({
      landUseCategory,
      baselineUnits: input.baselineUnits,
      proposedUnits: input.proposedUnits,
      baselineCommercialFloorAreaM2: input.baselineCommercialFloorAreaM2,
      proposedCommercialFloorAreaM2: input.proposedCommercialFloorAreaM2,
      ssruOrAffordableExemption: input.ssruOrAffordableExemption,
    });

    const payload: CoctDevelopmentChargesPayload = {
      kind: 'coct_development_charges',
      landUseCategory,
      landUseSource,
      zoningCode,
      estimate,
      statutoryReference: COCT_DC_TARIFF_META.statutoryReference,
      disclaimer: estimate.disclaimer || COCT_DC_TARIFF_META.disclaimer,
    };

    const assertions: string[] = [
      `Land-use category: ${landUseCategory}${zoningCode ? ` (inferred from ${zoningCode})` : ''}`,
      `Net additional demand: ${estimate.netAdditionalUnits} residential unit(s), ${estimate.netAdditionalCommercialFloorAreaM2} m² commercial GLA`,
      `Total Development Charges (excl. VAT): ${formatZar(estimate.netPayableZar)}`,
      `VAT (${COCT_DC_TARIFF_META.vatRatePct}%): ${formatZar(estimate.estimatedVatZar)}; Total (incl. VAT): ${formatZar(estimate.netPayableInclVatZar)}`,
      `Tariff schedule: ${estimate.tariffScheduleVersion} (${COCT_DC_TARIFF_META.financialYear}, effective ${estimate.tariffEffectiveDate})`,
      payload.disclaimer,
    ];

    const evidence: EvidenceItem[] = [
      {
        id: `ev-coct-dc-${ctx.traceId || 'run'}-${landUseCategory}`,
        tier: 0,
        source: 'computed-coct-development-charges',
        sourceUrl: COCT_DC_SOURCE_URL,
        toolName: 'coct_development_charges',
        capturedAt: new Date().toISOString(),
        geometryType: 'none',
        confidence: 'high',
        assertions,
      },
    ];

    const serviceLines = estimate.items.map(
      (item) => `• ${item.serviceLabel}: ${formatZar(item.netChargeZar)}`
    );

    const summaryLines = [
      `CoCT Development Charges Estimate (${landUseCategory}${zoningCode ? ` via ${zoningCode}` : ''}, ${COCT_DC_TARIFF_META.financialYear}):`,
      `• Net Demand: ${estimate.netAdditionalUnits} unit(s), ${estimate.netAdditionalCommercialFloorAreaM2} m² GLA`,
      ...serviceLines,
      `• Total excl. VAT: ${formatZar(estimate.netPayableZar)} | VAT (${COCT_DC_TARIFF_META.vatRatePct}%): ${formatZar(estimate.estimatedVatZar)} | Total incl. VAT: ${formatZar(estimate.netPayableInclVatZar)}`,
      `• Advisory Disclaimer: ${payload.disclaimer}`,
    ];

    return {
      content: [
        { type: 'json', data: payload },
        { type: 'text', text: summaryLines.join('\n') },
      ],
      evidence,
    };
  },
};
