/**
 * ============================================================
 * FILE: src/agent-core/tools/inclusionaryIncentive.ts
 * PURPOSE:
 *   Zero-egress Tier-0 agent-core adapter for City of Cape Town
 *   inclusionary housing density bonuses, PT1/PT2 parking relief,
 *   MPBL Item 139 Development Charges rebates, SARS Section 13quat(3A)(a)
 *   low-cost residential tax incentives, and indicative SHRZ eligibility.
 *   Delegates deterministically to InclusionaryIncentiveService.
 *
 * RESPONSIBILITIES:
 *   - Validate EPSG:4326 [lng, lat] center coordinates and reject Null-Island
 *     [0, 0] before evaluation.
 *   - Normalize optional $step-chained zoningCode and erfAreaSqm inputs.
 *   - Delegate stacked incentive computation to
 *     InclusionaryIncentiveService.evaluateInclusionaryIncentives.
 *   - Preserve draft-policy vs promulgated-statutory provenance disclaimers
 *     in JSON output, prose summary, and Tier-0 EvidenceItem assertions.
 *
 * ARCHITECTURE ROLE:
 *   Registered in src/agent-core/tools/registry.ts as 'inclusionary_incentive'.
 *   Pure TypeScript, zero Express/Firebase imports, zero egress.
 *
 * KEY ELEMENTS:
 *   - InclusionaryIncentiveToolInput
 *   - InclusionaryIncentiveToolPayload
 *   - inclusionaryIncentiveTool
 *
 * DEPENDENCIES:
 *   - ../types (AgentToolContext, CapeWiseTool, EvidenceItem, LngLat, ToolResult)
 *   - ../../services/planning/InclusionaryIncentiveService
 *   - ../../utils/coordinateGuards
 *
 * DATA FLOW:
 *   Input: { center, zoningCode?, erfAreaSqm?, parkingZone?, setAsideSharePct?, ... }
 *   Output: ToolResult with InclusionaryIncentiveToolPayload JSON, advisory prose,
 *           and Tier-0 EvidenceItem[]
 *
 * CHANGE NOTES:
 *   - 2027-01-02: Created Tier-0 zero-egress adapter for InclusionaryIncentiveService.
 *
 * AI AGENT NOTES:
 *   - Pure deterministic Tier-0 tool (costEstimateCent: 0, egress: []).
 *   - Always separate draft inclusionary policy modeling assumptions from
 *     promulgated DMS 2015 / MPBL Item 139 / SARS Section 13quat rules.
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
  InclusionaryIncentiveService,
  type InclusionaryIncentiveResult,
  type InclusionaryParkingZone,
} from '../../services/planning/InclusionaryIncentiveService';
import {
  NULL_ISLAND_EPSILON_1E4,
  extractValidLngLat,
} from '../../utils/coordinateGuards';

export interface InclusionaryIncentiveToolInput {
  center: LngLat;
  zoningCode?: string | { zoneCode?: unknown; CODE?: unknown; ZONING_CODE?: unknown } | null;
  erfAreaSqm?: number | { primaryAreaSqm?: unknown; areaSqm?: unknown } | null;
  parcelLabel?: string;
  suburb?: string;
  setAsideSharePct?: number;
  bonusFloorFactorPct?: number;
  averageUnitSizeSqm?: number;
  parkingZone?: InclusionaryParkingZone;
  applyAffordableDcExemption?: boolean;
  estimatedBuildCostPerSqmZar?: number;
  marginalTaxRatePercent?: number;
  discountRatePercent?: number;
}

export interface InclusionaryIncentiveToolPayload {
  kind: 'inclusionary_incentive';
  result: InclusionaryIncentiveResult;
  statutoryDisclaimer: string;
}

const INCLUSIONARY_SOURCE_URL = 'local://inclusionaryIncentiveService';

function extractZoningCode(raw: InclusionaryIncentiveToolInput['zoningCode']): string | null {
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

function extractAreaSqm(raw: InclusionaryIncentiveToolInput['erfAreaSqm']): number | null {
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

function formatZar(amount: number): string {
  return `R ${Math.round(amount).toLocaleString('en-US')}`;
}

export const inclusionaryIncentiveTool: CapeWiseTool<InclusionaryIncentiveToolInput> = {
  name: 'inclusionary_incentive',
  description:
    'Evaluate Cape Town Social Housing Restructuring Zone (SHRZ) eligibility, draft inclusionary housing density bonuses, PT1/PT2 parking relief, MPBL Item 139 DC rebates, and SARS Section 13quat(3A)(a) low-cost residential tax incentives for a parcel (Tier-0, zero egress).',
  tier: 'planning',
  costEstimateCent: 0,
  requiresAuth: true,
  egress: [],
  inputSchema: {
    type: 'object',
    properties: {
      center: {
        type: 'array',
        items: { type: 'number' },
        minItems: 2,
        maxItems: 2,
        description: '[lng, lat] in EPSG:4326 (Null-Island [0, 0] rejected)',
      },
      zoningCode: {
        type: 'string',
        description: 'CoCT DMS 2015 zoning code (e.g. GR2, GR4, MU2, GB1) or $step reference from cct_zoning',
      },
      erfAreaSqm: {
        type: 'number',
        minimum: 1,
        description: 'Parcel erf extent in square metres (or $step reference from cct_parcels)',
      },
      parcelLabel: {
        type: 'string',
        description: 'Optional parcel or erf label for provenance',
      },
      suburb: {
        type: 'string',
        description: 'Optional official suburb name',
      },
      setAsideSharePct: {
        type: 'number',
        minimum: 0,
        maximum: 100,
        description: 'Draft policy affordable unit set-aside share percent (default 20)',
      },
      bonusFloorFactorPct: {
        type: 'number',
        minimum: 0,
        maximum: 100,
        description: 'Draft policy bonus floor factor uplift percent (default 25)',
      },
      averageUnitSizeSqm: {
        type: 'number',
        minimum: 15,
        maximum: 300,
        description: 'Average gross floor area per dwelling unit in m² (default 55)',
      },
      parkingZone: {
        type: 'string',
        enum: ['Standard', 'PT1', 'PT2'],
        description: 'DMS 2015 public transport parking area classification',
      },
      applyAffordableDcExemption: {
        type: 'boolean',
        description: 'Apply MPBL Item 139 affordable housing Development Charges rebate (default true)',
      },
      estimatedBuildCostPerSqmZar: {
        type: 'number',
        minimum: 0,
        description: 'Estimated construction cost per m² in ZAR excluding land',
      },
      marginalTaxRatePercent: {
        type: 'number',
        minimum: 0,
        maximum: 60,
        description: 'Investor marginal tax rate percent for UDZ simulation (default 27)',
      },
      discountRatePercent: {
        type: 'number',
        minimum: 0,
        maximum: 50,
        description: 'Discount rate percent for UDZ NPV calculation (default 10)',
      },
    },
    required: ['center'],
  },
  handler: (rawInput: InclusionaryIncentiveToolInput, ctx: AgentToolContext): ToolResult => {
    const input = rawInput ?? ({} as InclusionaryIncentiveToolInput);
    const center = extractValidLngLat(input.center, NULL_ISLAND_EPSILON_1E4);
    if (!center) {
      throw new Error(
        'Null-Island or invalid EPSG:4326 [lng, lat] coordinates rejected for inclusionary_incentive'
      );
    }

    const zoningCode = extractZoningCode(input.zoningCode);
    const erfAreaSqm = extractAreaSqm(input.erfAreaSqm);

    const result = InclusionaryIncentiveService.evaluateInclusionaryIncentives({
      coordinates: center,
      zoningCode,
      erfAreaSqm,
      parcelLabel: input.parcelLabel ?? null,
      suburb: input.suburb ?? null,
      setAsideSharePct: input.setAsideSharePct,
      bonusFloorFactorPct: input.bonusFloorFactorPct,
      averageUnitSizeSqm: input.averageUnitSizeSqm,
      parkingZone: input.parkingZone,
      applyAffordableDcExemption: input.applyAffordableDcExemption,
      estimatedBuildCostPerSqmZar: input.estimatedBuildCostPerSqmZar,
      marginalTaxRatePercent: input.marginalTaxRatePercent,
      discountRatePercent: input.discountRatePercent,
    });

    const statutoryDisclaimer = [
      result.provenance.draftPolicyNote,
      result.provenance.statutoryRulesNote,
      result.provenance.spatialBoundariesNote,
    ].join(' ');

    const payload: InclusionaryIncentiveToolPayload = {
      kind: 'inclusionary_incentive',
      result,
      statutoryDisclaimer,
    };

    const assertions: string[] = [];
    let summary: string;
    let confidence: EvidenceItem['confidence'] = 'high';

    if (result.status === 'available') {
      summary =
        `Inclusionary housing & SHRZ incentive model (${result.zoningCode}, ${result.erfAreaSqm} m²): ` +
        `base ${result.scenario.baseGfaSqm} m² -> bonus ${result.scenario.bonusGfaSqm} m² ` +
        `(${result.scenario.totalBonusScenarioUnits} total units: ${result.scenario.marketUnits} market, ` +
        `${result.scenario.affordableUnits} affordable); SHRZ=${result.shrz.isEligible ? result.shrz.zoneName : 'outside'}; ` +
        `DC rebate ${formatZar(result.stackedSummary.dcRebateZar)}, UDZ NPV ${formatZar(result.stackedSummary.udzTaxNpvZar)}, ` +
        `stacked financial benefit ${formatZar(result.stackedSummary.totalStackedFinancialBenefitZar)}. ` +
        `${result.provenance.draftPolicyLabel}.`;
      assertions.push(
        `Status: available (${result.zoningCode}, ${result.erfAreaSqm} m², DMS ${result.dmsScheduleVersion})`,
        `Bonus GFA: ${result.scenario.baseGfaSqm} m² -> ${result.scenario.bonusGfaSqm} m² (+${result.scenario.additionalGfaSqm} m²); units: ${result.scenario.marketUnits} market + ${result.scenario.affordableUnits} affordable`,
        `SHRZ eligibility: ${result.shrz.isEligible ? `inside ${result.shrz.zoneName}` : `outside (nearest: ${result.shrz.nearestZoneName}, ${result.shrz.distanceMeters} m)`}`,
        `Stacked financial incentives: DC rebate ${formatZar(result.stackedSummary.dcRebateZar)} + UDZ NPV ${formatZar(result.stackedSummary.udzTaxNpvZar)} = ${formatZar(result.stackedSummary.totalStackedFinancialBenefitZar)}`,
        result.provenance.draftPolicyNote,
        result.provenance.spatialBoundariesNote
      );
    } else {
      confidence = 'low';
      summary =
        `Inclusionary housing model status: ${result.status}. ` +
        `${result.unavailableReasons.join(' ')} ${result.provenance.statutoryRulesNote}`;
      assertions.push(
        `Fail-closed status: ${result.status}`,
        ...result.unavailableReasons,
        result.provenance.statutoryRulesNote
      );
    }

    const evidence: EvidenceItem = {
      id: `${ctx.traceId}:inclusionary_incentive`,
      source: 'computed-inclusionary-incentive',
      sourceUrl: INCLUSIONARY_SOURCE_URL,
      toolName: 'inclusionary_incentive',
      capturedAt: new Date().toISOString(),
      geometryType: 'point',
      confidence,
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
