/**
 * ============================================================
 * FILE: src/agent-core/tools/microDeveloperYield.ts
 * PURPOSE:
 *   Zero-egress Tier-0 agent-core adapter for City of Cape Town Small-Scale
 *   Rental Unit (SSRU) and PT1/PT2 micro-developer yield screening on SR1,
 *   SR2, and GR1-GR6 residential erven. Delegates deterministically to
 *   evaluateMicroDeveloperYield().
 *
 * RESPONSIBILITIES:
 *   - Validate optional EPSG:4326 [lng, lat] coordinates and reject
 *     Null-Island [0, 0] before evaluation.
 *   - Normalize $step-chained zoningCode and erfAreaSqm inputs and fail
 *     closed with status 'ineligible_zoning' or 'unavailable' when zoning
 *     is outside SR1/SR2/GR1-GR6 or erf area is missing.
 *   - Delegate bulk envelope, PT1/PT2 parking relief, MPBL Item 139 DC
 *     rebates, and rental yield payback to evaluateMicroDeveloperYield.
 *   - Preserve ANNEXURE6_FIXED_UTILITIES_VERIFIED and indicative statutory
 *     compliance guardrails in JSON, prose summary, and Tier-0 EvidenceItem.
 *
 * ARCHITECTURE ROLE:
 *   Registered in src/agent-core/tools/registry.ts as 'micro_developer_yield'.
 *   Pure TypeScript, zero Express/Firebase imports, zero egress.
 *
 * KEY ELEMENTS:
 *   - MicroDeveloperYieldToolInput
 *   - MicroDeveloperYieldToolPayload
 *   - microDeveloperYieldTool
 *
 * DEPENDENCIES:
 *   - ../types (AgentToolContext, CapeWiseTool, EvidenceItem, LngLat, ToolResult)
 *   - ../../services/planning/microDeveloperYieldScreener
 *   - ../../services/permitwise/OpportunityScoringService (ParkingZone)
 *   - ../../utils/microDeveloperScreenerUrl
 *   - ../../utils/coordinateGuards
 *
 * DATA FLOW:
 *   Input: { zoningCode?, erfAreaSqm?, center?, parkingZone?, ... }
 *   Output: ToolResult with MicroDeveloperYieldToolPayload JSON, prose,
 *           and Tier-0 EvidenceItem[]
 *
 * CHANGE NOTES:
 *   - 2027-01-02: Created Tier-0 zero-egress adapter for microDeveloperYieldScreener.
 *
 * AI AGENT NOTES:
 *   - Pure deterministic Tier-0 tool (costEstimateCent: 0, egress: []).
 *   - Never claim municipal approval or include unverified Annexure 6 utility charges.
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
  DEFAULT_MICRO_DEVELOPER_INPUT,
  evaluateMicroDeveloperYield,
  type MicroDeveloperScreenerResult,
} from '../../services/planning/microDeveloperYieldScreener';
import type { ParkingZone } from '../../services/permitwise/OpportunityScoringService';
import type { MicroDeveloperZone } from '../../utils/microDeveloperScreenerUrl';
import {
  NULL_ISLAND_EPSILON_1E4,
  extractValidLngLat,
} from '../../utils/coordinateGuards';

export interface MicroDeveloperYieldToolInput {
  zoningCode?: string | { zoneCode?: unknown; CODE?: unknown; ZONING_CODE?: unknown } | null;
  erfAreaSqm?: number | { primaryAreaSqm?: unknown; areaSqm?: unknown } | null;
  center?: LngLat;
  existingGfaSqm?: number;
  existingUnits?: number;
  parkingZone?: ParkingZone;
  averageUnitSizeSqm?: number;
  buildCostPerSqmZar?: number;
  monthlyRentPerUnitZar?: number;
  operatingExpenseRatioPct?: number;
  ssruOrAffordableExemption?: boolean;
}

export interface MicroDeveloperYieldToolPayload {
  kind: 'micro_developer_yield';
  status: 'available' | 'ineligible_zoning' | 'unavailable';
  zoningCode: string | null;
  erfAreaSqm: number | null;
  result: MicroDeveloperScreenerResult | null;
  unavailableReason?: string;
  statutoryDisclaimer: string;
}

const MICRO_DEVELOPER_SOURCE_URL = 'local://microDeveloperYieldScreener';
const SUPPORTED_MICRO_DEVELOPER_ZONES: readonly MicroDeveloperZone[] = [
  'SR1',
  'SR2',
  'GR1',
  'GR2',
  'GR3',
  'GR4',
  'GR5',
  'GR6',
];
const SUPPORTED_ZONES_SET = new Set<string>(SUPPORTED_MICRO_DEVELOPER_ZONES);
const DEFAULT_STATUTORY_DISCLAIMER =
  'Indicative SSRU micro-developer pre-screening only under CoCT DMS 2015 and MPBL Item 139. Does not constitute municipal planning approval, building plan approval, or verified Annexure 6 utility billing.';

function extractZoningCode(raw: MicroDeveloperYieldToolInput['zoningCode']): string | null {
  if (typeof raw === 'string') {
    const trimmed = raw.trim().toUpperCase();
    return trimmed && trimmed !== 'UNKNOWN' ? trimmed : null;
  }
  if (raw && typeof raw === 'object') {
    const candidate = raw.zoneCode ?? raw.CODE ?? raw.ZONING_CODE;
    if (typeof candidate === 'string') {
      const trimmed = candidate.trim().toUpperCase();
      return trimmed && trimmed !== 'UNKNOWN' ? trimmed : null;
    }
  }
  return null;
}

function extractAreaSqm(raw: MicroDeveloperYieldToolInput['erfAreaSqm']): number | null {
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

export const microDeveloperYieldTool: CapeWiseTool<MicroDeveloperYieldToolInput> = {
  name: 'micro_developer_yield',
  description:
    'Evaluate Small-Scale Rental Unit (SSRU) and PT1/PT2 micro-developer capacity, parking relief, MPBL Item 139 Development Charges rebates, and rental yield payback for Cape Town SR1, SR2, and GR1-GR6 residential erven (Tier-0, zero egress).',
  tier: 'planning',
  costEstimateCent: 0,
  requiresAuth: true,
  egress: [],
  inputSchema: {
    type: 'object',
    properties: {
      zoningCode: {
        type: 'string',
        description:
          'CoCT residential DMS 2015 zoning code (SR1, SR2, GR1-GR6) or $step reference from cct_zoning',
      },
      erfAreaSqm: {
        type: 'number',
        minimum: 1,
        description: 'Parcel erf extent in square metres (or $step reference from cct_parcels)',
      },
      center: {
        type: 'array',
        items: { type: 'number' },
        minItems: 2,
        maxItems: 2,
        description: 'Optional [lng, lat] in EPSG:4326 for provenance (Null-Island [0, 0] rejected)',
      },
      existingGfaSqm: {
        type: 'number',
        minimum: 0,
        description: 'Existing gross floor area on the erf in m² (default 0)',
      },
      existingUnits: {
        type: 'number',
        minimum: 0,
        description: 'Existing residential units on the erf',
      },
      parkingZone: {
        type: 'string',
        enum: ['STANDARD', 'PT1', 'PT2'],
        description: 'DMS Table 13 parking area classification (default PT2)',
      },
      averageUnitSizeSqm: {
        type: 'number',
        minimum: 18,
        maximum: 120,
        description: 'Average SSRU unit floor area in m² (default 35)',
      },
      buildCostPerSqmZar: {
        type: 'number',
        minimum: 0,
        description: 'Indicative construction cost per m² in ZAR (default 12500)',
      },
      monthlyRentPerUnitZar: {
        type: 'number',
        minimum: 0,
        description: 'Indicative monthly rent per unit in ZAR (default 5500)',
      },
      operatingExpenseRatioPct: {
        type: 'number',
        minimum: 0,
        maximum: 100,
        description: 'Operating expense ratio percent (default 25)',
      },
      ssruOrAffordableExemption: {
        type: 'boolean',
        description: 'Apply MPBL Item 139 SSRU/affordable DC rebate (default true)',
      },
    },
  },
  handler: (rawInput: MicroDeveloperYieldToolInput, ctx: AgentToolContext): ToolResult => {
    const input = rawInput ?? {};
    let validatedCenter: LngLat | null = null;
    if (input.center !== undefined) {
      validatedCenter = extractValidLngLat(input.center, NULL_ISLAND_EPSILON_1E4);
      if (!validatedCenter) {
        throw new Error(
          'Null-Island or invalid EPSG:4326 [lng, lat] coordinates rejected for micro_developer_yield'
        );
      }
    }

    const zoningCode = extractZoningCode(input.zoningCode);
    const erfAreaSqm = extractAreaSqm(input.erfAreaSqm);

    if (!zoningCode || !SUPPORTED_ZONES_SET.has(zoningCode)) {
      const reason = zoningCode
        ? `Zoning "${zoningCode}" is outside the supported SSRU residential zones (${SUPPORTED_MICRO_DEVELOPER_ZONES.join(', ')}).`
        : 'Residential zoning code (SR1, SR2, or GR1-GR6) is required for SSRU micro-developer yield screening.';
      const payload: MicroDeveloperYieldToolPayload = {
        kind: 'micro_developer_yield',
        status: zoningCode ? 'ineligible_zoning' : 'unavailable',
        zoningCode,
        erfAreaSqm,
        result: null,
        unavailableReason: reason,
        statutoryDisclaimer: DEFAULT_STATUTORY_DISCLAIMER,
      };
      const evidence: EvidenceItem = {
        id: `${ctx.traceId}:micro_developer_yield`,
        source: 'computed-micro-developer-yield',
        sourceUrl: MICRO_DEVELOPER_SOURCE_URL,
        toolName: 'micro_developer_yield',
        capturedAt: new Date().toISOString(),
        geometryType: validatedCenter ? 'point' : 'none',
        confidence: 'low',
        tier: 0,
        assertions: [
          `Fail-closed status: ${payload.status}`,
          reason,
          DEFAULT_STATUTORY_DISCLAIMER,
        ],
      };
      return {
        content: [
          { type: 'text', text: `Micro-developer SSRU screen (${payload.status}): ${reason} ${DEFAULT_STATUTORY_DISCLAIMER}` },
          { type: 'json', data: payload },
        ],
        evidence: [evidence],
      };
    }

    if (!erfAreaSqm) {
      const reason = 'Positive parcel erfAreaSqm is required for SSRU micro-developer yield screening.';
      const payload: MicroDeveloperYieldToolPayload = {
        kind: 'micro_developer_yield',
        status: 'unavailable',
        zoningCode,
        erfAreaSqm: null,
        result: null,
        unavailableReason: reason,
        statutoryDisclaimer: DEFAULT_STATUTORY_DISCLAIMER,
      };
      const evidence: EvidenceItem = {
        id: `${ctx.traceId}:micro_developer_yield`,
        source: 'computed-micro-developer-yield',
        sourceUrl: MICRO_DEVELOPER_SOURCE_URL,
        toolName: 'micro_developer_yield',
        capturedAt: new Date().toISOString(),
        geometryType: validatedCenter ? 'point' : 'none',
        confidence: 'low',
        tier: 0,
        assertions: [`Fail-closed status: unavailable`, reason, DEFAULT_STATUTORY_DISCLAIMER],
      };
      return {
        content: [
          { type: 'text', text: `Micro-developer SSRU screen (unavailable): ${reason} ${DEFAULT_STATUTORY_DISCLAIMER}` },
          { type: 'json', data: payload },
        ],
        evidence: [evidence],
      };
    }

    const result = evaluateMicroDeveloperYield({
      zoningCode: zoningCode as MicroDeveloperZone,
      erfAreaSqm,
      existingGfaSqm: input.existingGfaSqm,
      existingUnits: input.existingUnits,
      parkingZone: input.parkingZone ?? DEFAULT_MICRO_DEVELOPER_INPUT.parkingZone,
      averageUnitSizeSqm: input.averageUnitSizeSqm,
      buildCostPerSqmZar: input.buildCostPerSqmZar,
      monthlyRentPerUnitZar: input.monthlyRentPerUnitZar,
      operatingExpenseRatioPct: input.operatingExpenseRatioPct,
      ssruOrAffordableExemption: input.ssruOrAffordableExemption,
    });

    const payload: MicroDeveloperYieldToolPayload = {
      kind: 'micro_developer_yield',
      status: 'available',
      zoningCode,
      erfAreaSqm,
      result,
      statutoryDisclaimer: result.compliance.indicativeStatutoryDisclaimer,
    };

    const summary =
      `SSRU micro-developer yield screen (${zoningCode}, ${erfAreaSqm} m², ${result.parking.parkingZone}): ` +
      `${result.capacity.indicativeNewUnits} indicative new units (${result.capacity.totalProposedUnits} total), ` +
      `effective parking ${result.parking.effectiveBayRequirement} bays (${result.parking.baysSaved} saved), ` +
      `net yield ${result.proForma.netYieldPct}%` +
      `${result.proForma.paybackYears !== null ? `, payback ${result.proForma.paybackYears} yrs` : ''}. ` +
      `${result.compliance.indicativeStatutoryDisclaimer}`;

    const evidence: EvidenceItem = {
      id: `${ctx.traceId}:micro_developer_yield`,
      source: 'computed-micro-developer-yield',
      sourceUrl: MICRO_DEVELOPER_SOURCE_URL,
      toolName: 'micro_developer_yield',
      capturedAt: new Date().toISOString(),
      geometryType: validatedCenter ? 'point' : 'none',
      confidence: 'high',
      tier: 0,
      assertions: [
        `SSRU capacity (${zoningCode}, ${erfAreaSqm} m²): ${result.capacity.indicativeNewUnits} indicative new units, max GFA ${result.capacity.maxPermissibleGfaSqm} m²`,
        `Parking (${result.parking.parkingZone}): ${result.parking.effectiveBayRequirement} effective bays (${result.parking.baysSaved} saved vs standard)`,
        `Indicative yield: gross ${result.proForma.grossYieldPct}%, net ${result.proForma.netYieldPct}%, payback ${result.proForma.paybackYears ?? 'N/A'} years`,
        result.compliance.annexure6ExclusionNotice,
        result.compliance.indicativeStatutoryDisclaimer,
      ],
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
