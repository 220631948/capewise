/**
 * ============================================================
 * FILE: src/agent-core/tools/coctMunicipalRates.ts
 * PURPOSE:
 *   Zero-egress Tier-0 agent tool for estimating City of Cape Town (CoCT)
 *   municipal property rates across FY2025 and FY2026/27 post-SAPOA tariffs.
 *   Supports automatic rating-category inference from upstream cct_zoning
 *   DMS codes via $step references and surfaces statutory rebates, valuation
 *   sanity warnings, and Annexure 6 utility verification status.
 *
 * RESPONSIBILITIES:
 *   - Infer CoctRatesCategory from optional zoningCode using
 *     classifyCoctZoningToCategory() (zero duplicated tariff/zoning rules)
 *   - Reject agricultural and unsupported categories with clear errors
 *   - Compute FY2026/27 post-SAPOA rates via computeCoctRates() while
 *     preserving ANNEXURE6_FIXED_UTILITIES_VERIFIED gating
 *   - Compute optional FY2025 baseline rates via coctFY2025() and exact
 *     monthly/annual ZAR deltas
 *   - Run checkValuationSanityZar() to flag shorthand or unusually low values
 *   - Gracefully prompt for a ZAR market value when omitted on parcel-anchored
 *     queries (since CoCT Property FeatureServer omits valuation figures)
 *
 * ARCHITECTURE ROLE:
 *   Registered in src/agent-core/tools/registry.ts as 'coct_municipal_rates'.
 *   Consumed by deterministicPlanner (chained after cct_zoning or standalone)
 *   and rendered by MunicipalRatesCard in UnifiedIntelligenceRail and
 *   GisAgentPanel.
 *
 * KEY ELEMENTS:
 *   - CoctMunicipalRatesInput
 *   - CoctFy2025RatesSummary
 *   - CoctMunicipalRatesPayload
 *   - isCoctMunicipalRatesPayload()
 *   - createCoctMunicipalRatesTool()
 *
 * DEPENDENCIES:
 *   - ../types (AgentEngineDeps, AgentToolContext, CapeWiseTool, EvidenceItem, ToolResult)
 *   - ../../services/municipalRatesService (Turf-free pure domain service)
 *   - ../../config/complianceFlags (ANNEXURE6_FIXED_UTILITIES_VERIFIED)
 *
 * DATA FLOW:
 *   Input:
 *     marketValueZar?: number, category?: CoctRatesCategory,
 *     zoningCode?: string | { zoneCode?: string }, compareFy2025?: boolean,
 *     includeFixedUtilities?: boolean, meterSizeMm?: CoctWaterMeterSizeMm
 *   Output:
 *     ToolResult containing CoctMunicipalRatesPayload JSON, prose summary,
 *     and Tier-0 EvidenceItem[].
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Initial implementation for chained parcel-to-rates workflow
 *     and structured agent rates summary cards.
 *   - 2026-12-30: Unified agricultural gating, RangeError validation, 32mm
 *     meter support, and full disclaimer/utility assertions in Tier-0 evidence.
 *   - 2026-12-30: Enforced fail-closed CoCT DMS zoning gating via classifyCoctZoning()
 *     for both explicit categories and zoningCode inference (AG/RU, CO1/CO2, OS,
 *     TR, UT, and unrecognized codes).
 *   - 2027-01-01: Included 'agricultural', 'community', and 'pbo' in
 *     inputSchema.properties.category.enum so planner-emitted agricultural and
 *     community/PBO queries reach the handler's fail-closed statutory MPRA gates
 *     instead of failing generic schema validation.
 *
 * AI AGENT NOTES:
 *   - Never import @turf/* here; keep Turf-free for lazy chunk boundaries.
 *   - Never duplicate tariff factors or exemption caps; always delegate to
 *     src/services/municipalRatesService.ts.
 *   - Preserve ANNEXURE6_FIXED_UTILITIES_VERIFIED gating at all times.
 * ============================================================
 */

import type {
  AgentEngineDeps,
  AgentToolContext,
  CapeWiseTool,
  EvidenceItem,
  ToolResult,
} from '../types';
import {
  checkValuationSanityZar,
  classifyCoctZoning,
  classifyCoctZoningToCategory,
  coctFY2025,
  computeCoctRates,
  type CoctRatesCategory,
  type CoctWaterMeterSizeMm,
  type ComputeCoctRatesResult,
  type UtilityScheduleStatus,
  type ValuationSanityCheck,
} from '../../services/municipalRatesService';
import { ANNEXURE6_FIXED_UTILITIES_VERIFIED } from '../../config/complianceFlags';
import { formatSignedZar, formatZar } from '../../utils/formatters';

export interface CoctMunicipalRatesInput {
  marketValueZar?: number | null;
  category?: CoctRatesCategory;
  zoningCode?: string | { zoneCode?: unknown; CODE?: unknown; ZONING_CODE?: unknown } | null;
  compareFy2025?: boolean;
  includeFixedUtilities?: boolean;
  meterSizeMm?: CoctWaterMeterSizeMm;
}

export interface CoctFy2025RatesSummary {
  taxYear: '2025';
  marketValueZar: number;
  exemptValueZar: number;
  taxableValueZar: number;
  monthlyRatesZar: number;
  annualRatesZar: number;
  bandName: string;
  bandTier: string;
  rebatePercent: number;
}

export interface CoctMunicipalRatesPayload {
  kind: 'coct_municipal_rates';
  status: 'calculated' | 'needs_market_value';
  marketValueZar: number | null;
  category: CoctRatesCategory;
  categorySource: 'explicit' | 'zoning_inferred' | 'default';
  zoningCode: string | null;
  fy2025: CoctFy2025RatesSummary | null;
  fy2026PostSapoa: ComputeCoctRatesResult | null;
  monthlyDeltaZar: number | null;
  annualDeltaZar: number | null;
  rebateCapExceeded: boolean;
  sanityCheck: ValuationSanityCheck | null;
  utilitiesStatus: UtilityScheduleStatus;
  disclaimers: string[];
  promptForMarketValue?: string;
}

const VALID_CATEGORIES = new Set<CoctRatesCategory>([
  'residential',
  'commercial',
  'industrial',
]);

const VALID_METER_SIZES = new Set<number>([15, 20, 25, 32, 40, 50, 80, 100, 150]);

const COCT_RATES_SOURCE_URL =
  'https://www.capetown.gov.za/Family%20and%20home/residential-utility-services/residential-water-and-sanitation-services/tariffs-and-charges';

function normalizeZoningCode(
  raw: CoctMunicipalRatesInput['zoningCode']
): string | null {
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    return trimmed || null;
  }
  if (raw && typeof raw === 'object') {
    const candidate = raw.zoneCode ?? raw.CODE ?? raw.ZONING_CODE;
    if (typeof candidate === 'string') {
      const trimmed = candidate.trim();
      return trimmed || null;
    }
  }
  return null;
}

function zoningLabelForFy2025(category: CoctRatesCategory, zoningCode: string | null): string {
  if (zoningCode && classifyCoctZoningToCategory(zoningCode) === category) {
    return zoningCode;
  }
  if (category === 'industrial') return 'General Industrial GI1';
  if (category === 'commercial') return 'General Business GB1';
  return 'Single Residential 1';
}

const WHOLE_ZAR_OPTIONS = { spaceAfterSymbol: true } as const;

export function isCoctMunicipalRatesPayload(
  value: unknown
): value is CoctMunicipalRatesPayload {
  if (!value || typeof value !== 'object') return false;
  const record = value as Record<string, unknown>;
  return (
    record.kind === 'coct_municipal_rates' &&
    (record.status === 'calculated' || record.status === 'needs_market_value') &&
    typeof record.category === 'string' &&
    typeof record.utilitiesStatus === 'string' &&
    Array.isArray(record.disclaimers)
  );
}

export function createCoctMunicipalRatesTool(_deps: AgentEngineDeps): CapeWiseTool {
  return {
    name: 'coct_municipal_rates',
    description:
      'Estimate City of Cape Town municipal property rates for FY2026/27 post-SAPOA tariffs with optional FY2025 comparison, zoning-to-category inference, valuation sanity checks, and Annexure 6 utility gating.',
    costEstimateCent: 0,
    tier: 'planning',
    requiresAuth: false,
    egress: [],
    inputSchema: {
      type: 'object',
      properties: {
        marketValueZar: {
          type: 'number',
          minimum: 0,
          description:
            'Property market valuation in South African Rand (ZAR). Optional when prompting after parcel lookup.',
        },
        category: {
          type: 'string',
          enum: ['residential', 'commercial', 'industrial', 'agricultural', 'community', 'pbo'],
          description:
            'Explicit CoCT rating category. Overrides zoningCode inference when provided (agricultural, community, and pbo are gated pending statutory tariff verification).',
        },
        zoningCode: {
          type: 'string',
          description:
            'Optional CoCT DMS zoning code (e.g. GB1, MU2, GI1, SR1) or $step reference from cct_zoning.',
        },
        compareFy2025: {
          type: 'boolean',
          description:
            'Include FY2025 baseline rates and exact monthly/annual ZAR delta (defaults to true).',
        },
        includeFixedUtilities: {
          type: 'boolean',
          description:
            'Request Annexure 6 fixed utility charges (gated by ANNEXURE6_FIXED_UTILITIES_VERIFIED; defaults to true).',
        },
        meterSizeMm: {
          type: 'number',
          enum: [15, 20, 25, 32, 40, 50, 80, 100, 150],
          description: 'Water meter diameter in millimetres (defaults to 15).',
        },
      },
    },
    handler: async (rawInput: unknown, ctx: AgentToolContext): Promise<ToolResult> => {
      const input = (rawInput ?? {}) as CoctMunicipalRatesInput & {
        category?: string;
      };
      const zoningCode = normalizeZoningCode(input.zoningCode);

      let category: CoctRatesCategory = 'residential';
      let categorySource: CoctMunicipalRatesPayload['categorySource'] = 'default';

      if (input.category !== undefined) {
        const normalizedCategory =
          typeof input.category === 'string'
            ? input.category.trim().toLowerCase()
            : String(input.category);
        if (normalizedCategory === 'agricultural') {
          throw new Error(
            'Agricultural rating category is gated pending tariff verification. Agricultural tariffs require manual verification against the MPRA 1:0.25 cap and local municipal roll.'
          );
        }
        if (normalizedCategory === 'community' || normalizedCategory === 'pbo') {
          throw new Error(
            'Community rating category is gated pending statutory verification: places of worship are exempt under MPRA s17(1)(i) and Public Benefit Organisations (PBOs) face a 1:0.25 cap under MPRA s19(1)(b). Please confirm the statutory rating category.'
          );
        }
        if (!VALID_CATEGORIES.has(normalizedCategory as CoctRatesCategory)) {
          throw new Error(
            `Unsupported CoCT rates category: ${String(input.category)}`
          );
        }
        category = normalizedCategory as CoctRatesCategory;
        categorySource = 'explicit';
      } else if (zoningCode) {
        const zoningClassification = classifyCoctZoning(zoningCode);
        if (zoningClassification.status === 'gated' || !zoningClassification.category) {
          if (zoningClassification.classification === 'agricultural') {
            throw new Error(
              `Agricultural rating category is gated pending tariff verification (zoning ${zoningCode}). Agricultural tariffs require manual verification against the MPRA 1:0.25 cap and local municipal roll.`
            );
          }
          if (zoningClassification.classification === 'community') {
            throw new Error(
              `Community zone "${zoningCode}" is gated pending statutory verification: places of worship are exempt under MPRA s17(1)(i) and Public Benefit Organisations (PBOs) face a 1:0.25 cap under MPRA s19(1)(b). Please confirm the statutory rating category.`
            );
          }
          throw new Error(
            zoningClassification.gateReason ??
              `Zoning code "${zoningCode}" is gated pending statutory verification. Please confirm an explicit rating category (residential, commercial, or industrial).`
          );
        }
        category = zoningClassification.category;
        categorySource = 'zoning_inferred';
      }

      const includeFixedUtilities = input.includeFixedUtilities ?? true;
      const compareFy2025 = input.compareFy2025 ?? true;
      const meterSizeMm: CoctWaterMeterSizeMm =
        typeof input.meterSizeMm === 'number' && VALID_METER_SIZES.has(input.meterSizeMm)
          ? (input.meterSizeMm as CoctWaterMeterSizeMm)
          : 15;

      // Scenario 2: Parcel-anchored query without a supplied ZAR market value.
      if (input.marketValueZar === undefined || input.marketValueZar === null) {
        const utilitiesStatus: UtilityScheduleStatus = includeFixedUtilities
          ? ANNEXURE6_FIXED_UTILITIES_VERIFIED
            ? 'VERIFIED'
            : 'PENDING_PRIMARY_ANNEXURE6_PDF'
          : 'EXCLUDED';

        const categoryLabel =
          categorySource === 'zoning_inferred' && zoningCode
            ? `${category} (inferred from zoning ${zoningCode})`
            : category;

        const promptForMarketValue =
          `Inferred rating category: ${categoryLabel}. Please provide a ZAR market value to calculate estimated municipal rates, because the City of Cape Town Property FeatureServer does not publish statutory valuation figures.`;

        const disclaimers = [
          'The City of Cape Town Property FeatureServer publishes parcel registry metadata only and does not expose municipal valuation roll figures.',
          'FY2026/27 post-SAPOA uniform rates estimate (1 July 2026 to 30 June 2027); excludes indigent, pensioner, and special-rating-area levies.',
        ];
        if (utilitiesStatus === 'PENDING_PRIMARY_ANNEXURE6_PDF') {
          disclaimers.push(
            'Fixed water, sanitation, and refuse availability charges are pending verification against the primary City of Cape Town FY2026/27 Annexure 6 tariff PDF and are excluded from numeric totals.'
          );
        }

        const payload: CoctMunicipalRatesPayload = {
          kind: 'coct_municipal_rates',
          status: 'needs_market_value',
          marketValueZar: null,
          category,
          categorySource,
          zoningCode,
          fy2025: null,
          fy2026PostSapoa: null,
          monthlyDeltaZar: null,
          annualDeltaZar: null,
          rebateCapExceeded: false,
          sanityCheck: null,
          utilitiesStatus,
          disclaimers,
          promptForMarketValue,
        };

        const evidence: EvidenceItem[] = [
          {
            id: `ev-coct-rates-prompt-${ctx.traceId || 'run'}-${category}`,
            tier: 0,
            source: 'computed-coct-municipal-rates',
            sourceUrl: COCT_RATES_SOURCE_URL,
            toolName: 'coct_municipal_rates',
            capturedAt: new Date().toISOString(),
            geometryType: 'none',
            confidence: 'high',
            assertions: [
              `Resolved rating category: ${categoryLabel}`,
              'Market valuation required: CoCT Property FeatureServer does not publish valuation figures',
              `Utilities Status: ${utilitiesStatus}`,
              ...disclaimers,
            ],
          },
        ];

        return {
          content: [
            { type: 'json', data: payload },
            { type: 'text', text: promptForMarketValue },
          ],
          evidence,
        };
      }

      if (
        typeof input.marketValueZar !== 'number' ||
        !Number.isFinite(input.marketValueZar) ||
        input.marketValueZar < 0
      ) {
        throw new RangeError(
          'marketValueZar must be a non-negative finite ZAR amount.'
        );
      }

      const marketValueZar = input.marketValueZar;
      const sanityCheck = checkValuationSanityZar(marketValueZar);
      // Always enforce the compile-time ANNEXURE6_FIXED_UTILITIES_VERIFIED flag;
      // never allow tool input to override annexure6FixedVerified to true.
      const fy2026PostSapoa = computeCoctRates({
        marketValueZar,
        category,
        meterSizeMm,
        includeFixedUtilities,
        annexure6FixedVerified: ANNEXURE6_FIXED_UTILITIES_VERIFIED,
      });

      let fy2025: CoctFy2025RatesSummary | null = null;
      let monthlyDeltaZar: number | null = null;
      let annualDeltaZar: number | null = null;

      if (compareFy2025) {
        const fy2025Raw = coctFY2025(
          marketValueZar,
          zoningLabelForFy2025(category, zoningCode)
        );
        const fy2025Annual = Math.round(fy2025Raw.monthlyPropertyRatesZar * 12);
        fy2025 = {
          taxYear: '2025',
          marketValueZar: fy2025Raw.valuationZar,
          exemptValueZar: fy2025Raw.exemptValueZar,
          taxableValueZar: fy2025Raw.taxableValueZar,
          monthlyRatesZar: fy2025Raw.monthlyPropertyRatesZar,
          annualRatesZar: fy2025Annual,
          bandName: fy2025Raw.band.name,
          bandTier: fy2025Raw.band.tier,
          rebatePercent: fy2025Raw.band.rebatePercent,
        };
        monthlyDeltaZar = fy2026PostSapoa.monthlyRatesZar - fy2025.monthlyRatesZar;
        annualDeltaZar = fy2026PostSapoa.annualRatesZar - fy2025.annualRatesZar;
      }

      const payload: CoctMunicipalRatesPayload = {
        kind: 'coct_municipal_rates',
        status: 'calculated',
        marketValueZar,
        category,
        categorySource,
        zoningCode,
        fy2025,
        fy2026PostSapoa,
        monthlyDeltaZar,
        annualDeltaZar,
        rebateCapExceeded: fy2026PostSapoa.rebateCapExceeded,
        sanityCheck,
        utilitiesStatus: fy2026PostSapoa.utilitiesStatus,
        disclaimers: fy2026PostSapoa.disclaimers,
      };

      const sanityWarning = sanityCheck.suspicious
        ? sanityCheck.suggestedZar !== null
          ? `Valuation sanity warning (${sanityCheck.reason}): did you mean ${formatZar(sanityCheck.suggestedZar, WHOLE_ZAR_OPTIONS)}?`
          : `Valuation sanity warning (${sanityCheck.reason}): unusually low ZAR valuation`
        : null;

      const assertions: string[] = [
        `Market Value: ${formatZar(marketValueZar, WHOLE_ZAR_OPTIONS)} (${category}${zoningCode ? `, zoning ${zoningCode}` : ''})`,
        `FY2026/27 Post-SAPOA Rates: ${formatZar(fy2026PostSapoa.monthlyRatesZar, WHOLE_ZAR_OPTIONS)}/mo (${formatZar(fy2026PostSapoa.annualRatesZar, WHOLE_ZAR_OPTIONS)}/yr)`,
        `Exemption Applied: ${formatZar(fy2026PostSapoa.exemptValueZar, WHOLE_ZAR_OPTIONS)}`,
        `Utilities Status: ${fy2026PostSapoa.utilitiesStatus}`,
      ];
      if (fy2025 && monthlyDeltaZar !== null && annualDeltaZar !== null) {
        assertions.push(
          `FY2025 Baseline Rates: ${formatZar(fy2025.monthlyRatesZar, WHOLE_ZAR_OPTIONS)}/mo (${formatZar(fy2025.annualRatesZar, WHOLE_ZAR_OPTIONS)}/yr); Delta: ${formatSignedZar(monthlyDeltaZar)}/mo (${formatSignedZar(annualDeltaZar)}/yr)`
        );
      }
      if (fy2026PostSapoa.rebateCapExceeded) {
        assertions.push('Residential rebate cap exceeded (market value above R 8,000,000)');
      }
      if (sanityWarning) {
        assertions.push(sanityWarning);
      }
      assertions.push(...fy2026PostSapoa.disclaimers);

      const evidence: EvidenceItem[] = [
        {
          id: `ev-coct-rates-${ctx.traceId || 'run'}-${category}-${Math.round(marketValueZar)}`,
          tier: 0,
          source: 'computed-coct-municipal-rates',
          sourceUrl: COCT_RATES_SOURCE_URL,
          toolName: 'coct_municipal_rates',
          capturedAt: new Date().toISOString(),
          geometryType: 'none',
          confidence: 'high',
          assertions,
        },
      ];

      const summaryLines = [
        `CoCT Municipal Rates Estimate (${category}${zoningCode ? ` via ${zoningCode}` : ''}, ${formatZar(marketValueZar, WHOLE_ZAR_OPTIONS)}):`,
        `• FY2026/27 Post-SAPOA: ${formatZar(fy2026PostSapoa.monthlyRatesZar, WHOLE_ZAR_OPTIONS)}/month (${formatZar(fy2026PostSapoa.annualRatesZar, WHOLE_ZAR_OPTIONS)}/year), exemption ${formatZar(fy2026PostSapoa.exemptValueZar, WHOLE_ZAR_OPTIONS)}`,
      ];
      if (fy2025 && monthlyDeltaZar !== null && annualDeltaZar !== null) {
        summaryLines.push(
          `• FY2025 Baseline: ${formatZar(fy2025.monthlyRatesZar, WHOLE_ZAR_OPTIONS)}/month (${formatZar(fy2025.annualRatesZar, WHOLE_ZAR_OPTIONS)}/year)`,
          `• Change (FY2025 → FY2026/27): ${formatSignedZar(monthlyDeltaZar)}/month (${formatSignedZar(annualDeltaZar)}/year)`
        );
      }
      if (fy2026PostSapoa.rebateCapExceeded) {
        summaryLines.push('• Note: Residential exemption cap exceeded (market value > R 8,000,000).');
      }
      if (sanityWarning) {
        summaryLines.push(`• ${sanityWarning}`);
      }
      if (fy2026PostSapoa.utilitiesStatus === 'PENDING_PRIMARY_ANNEXURE6_PDF') {
        summaryLines.push(
          '• Utilities: Fixed Annexure 6 utility charges are pending primary PDF verification and excluded from totals.'
        );
      }

      return {
        content: [
          { type: 'json', data: payload },
          { type: 'text', text: summaryLines.join('\n') },
        ],
        evidence,
      };
    },
  };
}
