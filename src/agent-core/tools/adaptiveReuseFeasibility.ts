/**
 * ============================================================
 * FILE: src/agent-core/tools/adaptiveReuseFeasibility.ts
 * PURPOSE:
 *   Zero-egress Tier-0 agent-core adapter for single-parcel office-to-residential
 *   adaptive reuse underwriting in the City of Cape Town. Delegates
 *   deterministically to AdaptiveReuseFeasibilityService.evaluateAdaptiveReuse.
 *
 * RESPONSIBILITIES:
 *   - Validate optional EPSG:4326 [lng, lat] center coordinates and reject
 *     Null-Island [0, 0] before evaluation.
 *   - Normalize optional $step-chained zoningCode and siteAreaSqm inputs.
 *   - Delegate DMS 2015 conversion rights, floor-plate daylighting, PT1/PT2
 *     parking bay deltas, net Development Charges with office-GLA credit,
 *     and SARS Section 13quat UDZ refurbishment comparison to
 *     AdaptiveReuseFeasibilityService.
 *   - Preserve fail-closed UNVERIFIED verdicts and all three statutory
 *     disclaimers in JSON, prose summary, and Tier-0 EvidenceItem assertions.
 *
 * ARCHITECTURE ROLE:
 *   Registered in src/agent-core/tools/registry.ts as 'adaptive_reuse_feasibility'.
 *   Pure TypeScript, zero Express/Firebase imports, zero egress.
 *
 * KEY ELEMENTS:
 *   - AdaptiveReuseFeasibilityToolInput
 *   - AdaptiveReuseFeasibilityToolPayload
 *   - adaptiveReuseFeasibilityTool
 *
 * DEPENDENCIES:
 *   - ../types (AgentToolContext, CapeWiseTool, EvidenceItem, LngLat, ToolResult)
 *   - ../../services/planning/AdaptiveReuseFeasibilityService
 *   - ../../services/permitwise/OpportunityScoringService (ParkingZone)
 *   - ../../types/tax (UdzPurchaseMode)
 *   - ../../utils/coordinateGuards
 *
 * DATA FLOW:
 *   Input: { zoningCode?, center?, baselineOfficeGlaM2?, proposedResidentialUnits?, ... }
 *   Output: ToolResult with AdaptiveReuseFeasibilityToolPayload JSON, prose,
 *           and Tier-0 EvidenceItem[]
 *
 * CHANGE NOTES:
 *   - 2027-01-02: Created Tier-0 zero-egress adapter for AdaptiveReuseFeasibilityService.
 *
 * AI AGENT NOTES:
 *   - Pure deterministic Tier-0 tool (costEstimateCent: 0, egress: []).
 *   - Fail closed on missing/unrecognized zoning or invalid coordinates.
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
  AdaptiveReuseFeasibilityService,
  type AdaptiveReuseFeasibilityReport,
} from '../../services/planning/AdaptiveReuseFeasibilityService';
import type { ParkingZone } from '../../services/permitwise/OpportunityScoringService';
import type { UdzPurchaseMode } from '../../types/tax';
import {
  NULL_ISLAND_EPSILON_1E4,
  extractValidLngLat,
} from '../../utils/coordinateGuards';

export interface AdaptiveReuseFeasibilityToolInput {
  zoningCode?: string | { zoneCode?: unknown; CODE?: unknown; ZONING_CODE?: unknown } | null;
  center?: LngLat;
  siteAreaSqm?: number | { primaryAreaSqm?: unknown; areaSqm?: unknown } | null;
  baselineOfficeGlaM2?: number;
  proposedCommercialGlaM2?: number;
  baselineUnits?: number;
  proposedResidentialUnits?: number;
  floorPlateDepthMeters?: number;
  parkingZone?: ParkingZone;
  enableConversionCredit?: boolean;
  ssruOrAffordableExemption?: boolean;
  refurbishmentCapexZar?: number;
  newErectionCapexZar?: number;
  udzPurchaseMode?: UdzPurchaseMode;
  marginalTaxRatePercent?: number;
  discountRatePercent?: number;
}

export interface AdaptiveReuseFeasibilityToolPayload {
  kind: 'adaptive_reuse_feasibility';
  report: AdaptiveReuseFeasibilityReport;
  disclaimers: AdaptiveReuseFeasibilityReport['disclaimers'];
}

const ADAPTIVE_REUSE_SOURCE_URL = 'local://adaptiveReuseFeasibilityService';

function extractZoningCode(raw: AdaptiveReuseFeasibilityToolInput['zoningCode']): string | null {
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    return trimmed && trimmed.toLowerCase() !== 'unknown' ? trimmed : null;
  }
  if (raw && typeof raw === 'object') {
    const candidate = raw.zoneCode ?? raw.CODE ?? raw.ZONING_CODE;
    if (typeof candidate === 'string') {
      const trimmed = candidate.trim();
      return trimmed && trimmed.toLowerCase() !== 'unknown' ? trimmed : null;
    }
  }
  return null;
}

function extractAreaSqm(raw: AdaptiveReuseFeasibilityToolInput['siteAreaSqm']): number | null {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
    return raw;
  }
  if (raw && typeof raw === 'object') {
    const candidate = Number(raw.primaryAreaSqm ?? raw.areaSqm);
    if (Number.isFinite(candidate) && candidate > 0) {
      return candidate;
    }
  }
  return null;
}

export const adaptiveReuseFeasibilityTool: CapeWiseTool<AdaptiveReuseFeasibilityToolInput> = {
  name: 'adaptive_reuse_feasibility',
  description:
    'Evaluate single-parcel commercial/office-to-residential adaptive reuse feasibility in Cape Town: DMS 2015 conversion rights (GB1-GB7, MU1-MU3), floor-plate daylighting depth, PT1/PT2 parking bay deltas, net Development Charges with office-GLA credit, and SARS Section 13quat UDZ refurbishment comparison (Tier-0, zero egress).',
  tier: 'planning',
  costEstimateCent: 0,
  requiresAuth: true,
  egress: [],
  inputSchema: {
    type: 'object',
    properties: {
      zoningCode: {
        type: 'string',
        description: 'CoCT DMS 2015 zoning code (e.g. GB5, GB7, MU2) or $step reference from cct_zoning',
      },
      center: {
        type: 'array',
        items: { type: 'number' },
        minItems: 2,
        maxItems: 2,
        description: 'Optional [lng, lat] in EPSG:4326 for UDZ eligibility (Null-Island [0, 0] rejected)',
      },
      siteAreaSqm: {
        type: 'number',
        minimum: 1,
        description: 'Optional site area in m² (or $step reference from cct_parcels)',
      },
      baselineOfficeGlaM2: {
        type: 'number',
        minimum: 0,
        description: 'Existing commercial/office GLA being surrendered in m² (defaults to 1000)',
      },
      proposedCommercialGlaM2: {
        type: 'number',
        minimum: 0,
        description: 'Retained or proposed commercial GLA in m² (defaults to 0)',
      },
      baselineUnits: {
        type: 'number',
        minimum: 0,
        description: 'Existing residential units on site (defaults to 0)',
      },
      proposedResidentialUnits: {
        type: 'number',
        minimum: 0,
        description: 'Proposed residential flat units after conversion (defaults to 12)',
      },
      floorPlateDepthMeters: {
        type: 'number',
        minimum: 1,
        description: 'Optional core-to-perimeter floor-plate depth in metres for daylighting check',
      },
      parkingZone: {
        type: 'string',
        enum: ['STANDARD', 'PT1', 'PT2'],
        description: 'CoCT DMS 2015 parking area classification (defaults to STANDARD)',
      },
      enableConversionCredit: {
        type: 'boolean',
        description: 'Apply surrendered commercial GLA credit to Development Charges (default true)',
      },
      ssruOrAffordableExemption: {
        type: 'boolean',
        description: 'Apply SSRU/affordable housing Development Charges rebate (default false)',
      },
      refurbishmentCapexZar: {
        type: 'number',
        minimum: 0,
        description: 'Estimated conversion/refurbishment CAPEX in ZAR for UDZ comparison',
      },
      newErectionCapexZar: {
        type: 'number',
        minimum: 0,
        description: 'Optional counterfactual new-erection CAPEX in ZAR for UDZ comparison',
      },
      udzPurchaseMode: {
        type: 'string',
        enum: ['developer_new_build', 'investor_purchase'],
        description: 'SARS Section 13quat UDZ purchase mode',
      },
      marginalTaxRatePercent: {
        type: 'number',
        minimum: 0,
        maximum: 60,
        description: 'Marginal tax rate percent (default 27)',
      },
      discountRatePercent: {
        type: 'number',
        minimum: 0,
        maximum: 50,
        description: 'Discount rate percent for UDZ NPV (default 10)',
      },
    },
  },
  handler: (rawInput: AdaptiveReuseFeasibilityToolInput, ctx: AgentToolContext): ToolResult => {
    const input = rawInput ?? {};
    let validatedCenter: LngLat | null = null;
    if (input.center !== undefined) {
      validatedCenter = extractValidLngLat(input.center, NULL_ISLAND_EPSILON_1E4);
      if (!validatedCenter) {
        throw new Error(
          'Null-Island or invalid EPSG:4326 [lng, lat] coordinates rejected for adaptive_reuse_feasibility'
        );
      }
    }

    const zoningCode = extractZoningCode(input.zoningCode);
    const siteAreaSqm = extractAreaSqm(input.siteAreaSqm);
    const baselineOfficeGlaM2 =
      typeof input.baselineOfficeGlaM2 === 'number' && Number.isFinite(input.baselineOfficeGlaM2)
        ? input.baselineOfficeGlaM2
        : 1000;
    const proposedResidentialUnits =
      typeof input.proposedResidentialUnits === 'number' &&
      Number.isFinite(input.proposedResidentialUnits)
        ? input.proposedResidentialUnits
        : 12;

    const report = AdaptiveReuseFeasibilityService.evaluateAdaptiveReuse({
      zoning: zoningCode,
      coord: validatedCenter,
      siteAreaSqm,
      baselineOfficeGlaM2,
      proposedCommercialGlaM2: input.proposedCommercialGlaM2,
      baselineUnits: input.baselineUnits,
      proposedResidentialUnits,
      floorPlateDepthMeters: input.floorPlateDepthMeters ?? null,
      parkingZone: input.parkingZone,
      enableConversionCredit: input.enableConversionCredit,
      ssruOrAffordableExemption: input.ssruOrAffordableExemption,
      refurbishmentCapexZar: input.refurbishmentCapexZar,
      newErectionCapexZar: input.newErectionCapexZar,
      udzPurchaseMode: input.udzPurchaseMode,
      marginalTaxRatePercent: input.marginalTaxRatePercent,
      discountRatePercent: input.discountRatePercent,
    });

    const payload: AdaptiveReuseFeasibilityToolPayload = {
      kind: 'adaptive_reuse_feasibility',
      report,
      disclaimers: report.disclaimers,
    };

    const summary =
      `Adaptive reuse feasibility verdict: ${report.verdict} (${report.verdictLabel}). ` +
      `${report.verdictSummary} Zoning: ${report.zoning.normalizedZone ?? 'UNVERIFIED'} (${report.zoning.regulatoryStatus}); ` +
      `Parking (${report.parking.selectedZone}): ${report.parking.status} (delta ${report.parking.netBayDelta} bays); ` +
      `UDZ coordinate status: ${report.udz.coordinateStatus}. ${report.disclaimers.dms2015}`;

    const assertions: string[] = [
      `Verdict: ${report.verdict} (${report.verdictLabel})`,
      `Zoning conversion status: ${report.zoning.normalizedZone ?? 'UNVERIFIED'} -> ${report.zoning.regulatoryStatus}`,
      `Floor-plate daylighting: ${report.floorPlate.tier} (${report.floorPlate.provenanceLabel})`,
      `Parking (${report.parking.selectedZone}): ${report.parking.status} (surrendered ${report.parking.surrenderedOfficeBays}, required ${report.parking.requiredFlatBays}, net delta ${report.parking.netBayDelta})`,
      report.disclaimers.dms2015,
      report.disclaimers.developmentCharges,
      report.disclaimers.udzTax,
    ];

    const evidence: EvidenceItem = {
      id: `${ctx.traceId}:adaptive_reuse_feasibility`,
      source: 'computed-adaptive-reuse',
      sourceUrl: ADAPTIVE_REUSE_SOURCE_URL,
      toolName: 'adaptive_reuse_feasibility',
      capturedAt: new Date().toISOString(),
      geometryType: validatedCenter ? 'point' : 'none',
      confidence: report.verdict === 'UNVERIFIED' ? 'low' : 'high',
      tier: 0,
      assertions,
    };

    return {
      content: [
        { type: 'text', text: summary },
        { type: 'json', data: payload },
      ],
      evidence: [evidence],
    };
  },
};
