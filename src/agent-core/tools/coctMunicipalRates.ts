/**
 * ============================================================
 * FILE: src/agent-core/tools/coctMunicipalRates.ts
 * PURPOSE:
 *   Tier-0 zero-egress agent-core tool for calculating deterministic City of
 *   Cape Town municipal property rates estimates for FY2026/27 post-SAPOA
 *   and FY2025 schedules.
 *
 * RESPONSIBILITIES:
 *   - Validate market valuation, rating category, tax year, and water meter size.
 *   - Delegate FY2026/27 post-SAPOA calculations to computeCoctRates().
 *   - Delegate FY2025 calculations to coctFY2025().
 *   - Run valuation sanity checks via checkValuationSanityZar() and surface
 *     MILLIONS_SHORTHAND / UNUSUALLY_LOW_ZAR warnings with suggested ZAR figures.
 *   - Preserve ANNEXURE6_FIXED_UTILITIES_VERIFIED gating (never allow caller
 *     input to force annexure6FixedVerified: true).
 *   - Emit structured JSON, concise plain-text summary, and Tier-0 EvidenceItem
 *     carrying statutory disclaimers and utilitiesStatus.
 *
 * ARCHITECTURE ROLE:
 *   Registered in src/agent-core/tools/registry.ts as 'coct_municipal_rates';
 *   invoked by deterministicPlanner (municipal_rates_estimate) and llmPlanner.
 *   Pure TypeScript with zero @turf/*, MapLibre, Firebase, or Express imports.
 *
 * KEY ELEMENTS:
 *   - CoctMunicipalRatesTaxYear, CoctMunicipalRatesInput
 *   - createCoctMunicipalRatesTool factory
 *
 * DEPENDENCIES:
 *   - ../types (AgentEngineDeps, AgentToolContext, CapeWiseTool, EvidenceItem, ToolResult)
 *   - ../../services/municipalRatesService (computeCoctRates, coctFY2025, checkValuationSanityZar)
 *   - ../../config/complianceFlags (ANNEXURE6_FIXED_UTILITIES_VERIFIED)
 *
 * DATA FLOW:
 *   Input:
 *     { marketValueZar, category?, taxYear?, meterSizeMm?, includeFixedUtilities?, zoning? }
 *   Output:
 *     ToolResult with structured rates breakdown JSON, plain-text summary,
 *     and Tier-0 EvidenceItem[].
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Created Tier-0 coct_municipal_rates tool delegating all
 *     tariff math to src/services/municipalRatesService.ts.
 *
 * AI AGENT NOTES:
 *   - Never duplicate tariff factors, exemption thresholds, or rebate caps here.
 *   - Never allow tool input to override ANNEXURE6_FIXED_UTILITIES_VERIFIED.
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
  coctFY2025,
  computeCoctRates,
  type CoctRatesCategory,
  type CoctWaterMeterSizeMm,
  type ValuationSanityCheck,
} from '../../services/municipalRatesService';
import { ANNEXURE6_FIXED_UTILITIES_VERIFIED } from '../../config/complianceFlags';

export type CoctMunicipalRatesTaxYear = '2026_27_POST_SAPOA' | '2025';

export interface CoctMunicipalRatesInput {
  marketValueZar: number;
  category?: CoctRatesCategory;
  taxYear?: CoctMunicipalRatesTaxYear;
  meterSizeMm?: CoctWaterMeterSizeMm;
  includeFixedUtilities?: boolean;
  zoning?: string;
}

const VALID_METER_SIZES: readonly CoctWaterMeterSizeMm[] = [
  15, 20, 25, 32, 40, 50, 80, 100, 150,
];

const COCT_RATES_SOURCE_URL =
  'https://www.capetown.gov.za/Family%20and%20home/residential-utility-services/property-rates';

function formatZar(value: number): string {
  return `R ${value.toLocaleString('en-US')}`;
}

function buildSanityWarning(
  marketValueZar: number,
  sanity: ValuationSanityCheck
): string | null {
  if (!sanity.suspicious || !sanity.reason) {
    return null;
  }
  if (sanity.reason === 'MILLIONS_SHORTHAND' && sanity.suggestedZar !== null) {
    return `Valuation ${formatZar(marketValueZar)} looks like millions shorthand (${sanity.reason}); did you mean ${formatZar(sanity.suggestedZar)}?`;
  }
  return `Valuation ${formatZar(marketValueZar)} is unusually low for a Cape Town property (${sanity.reason}); please confirm the full ZAR amount.`;
}

function resolveFy2025Zoning(
  category: CoctRatesCategory,
  explicitZoning?: string
): string {
  if (explicitZoning && explicitZoning.trim().length > 0) {
    return explicitZoning.trim();
  }
  if (category === 'industrial') {
    return 'General Industrial GI1';
  }
  if (category === 'commercial') {
    return 'General Business GB1';
  }
  return 'Single Residential 1';
}

export function createCoctMunicipalRatesTool(_deps: AgentEngineDeps): CapeWiseTool {
  return {
    name: 'coct_municipal_rates',
    description:
      'Calculate deterministic City of Cape Town FY2026/27 post-SAPOA or FY2025 municipal property rates estimates from a ZAR market valuation and rating category.',
    tier: 'planning',
    costEstimateCent: 0,
    requiresAuth: false,
    egress: [],
    inputSchema: {
      type: 'object',
      properties: {
        marketValueZar: {
          type: 'number',
          description: 'Property market valuation in South African Rand (ZAR).',
        },
        category: {
          type: 'string',
          enum: ['residential', 'commercial', 'industrial'],
          description:
            'City of Cape Town rating category (defaults to residential; agricultural is rejected pending tariff verification).',
        },
        taxYear: {
          type: 'string',
          enum: ['2026_27_POST_SAPOA', '2025'],
          description:
            'Municipal tariff schedule to apply (defaults to 2026_27_POST_SAPOA).',
        },
        meterSizeMm: {
          type: 'number',
          enum: [15, 20, 25, 32, 40, 50, 80, 100, 150],
          description:
            'Optional water meter diameter in mm when fixed utilities are requested (default 15).',
        },
        includeFixedUtilities: {
          type: 'boolean',
          description:
            'Whether to include Annexure 6 fixed utility availability charges when verified (default false).',
        },
        zoning: {
          type: 'string',
          description:
            'Optional zoning label forwarded to the FY2025 sliding-band schedule.',
        },
      },
      required: ['marketValueZar'],
    },
    handler: async (rawInput: unknown, ctx: AgentToolContext): Promise<ToolResult> => {
      const input = (rawInput ?? {}) as Partial<CoctMunicipalRatesInput> & {
        category?: string;
        taxYear?: string;
      };

      if (
        typeof input.marketValueZar !== 'number' ||
        !Number.isFinite(input.marketValueZar) ||
        input.marketValueZar < 0
      ) {
        throw new RangeError(
          'marketValueZar must be a non-negative finite ZAR amount.'
        );
      }

      const rawCategory = input.category ?? 'residential';
      const normalizedCategory =
        typeof rawCategory === 'string' ? rawCategory.trim().toLowerCase() : String(rawCategory);
      if (normalizedCategory === 'agricultural') {
        throw new Error(
          'Agricultural rating category is gated pending tariff verification.'
        );
      }
      if (
        normalizedCategory !== 'residential' &&
        normalizedCategory !== 'commercial' &&
        normalizedCategory !== 'industrial'
      ) {
        throw new Error(`Unsupported CoCT rates category: ${String(rawCategory)}`);
      }
      const category: CoctRatesCategory = normalizedCategory;

      const rawTaxYear = input.taxYear ?? '2026_27_POST_SAPOA';
      if (rawTaxYear !== '2026_27_POST_SAPOA' && rawTaxYear !== '2025') {
        throw new Error(
          `Unsupported taxYear: ${String(rawTaxYear)}. Expected '2026_27_POST_SAPOA' or '2025'.`
        );
      }
      const taxYear: CoctMunicipalRatesTaxYear = rawTaxYear;

      let meterSizeMm: CoctWaterMeterSizeMm = 15;
      if (input.meterSizeMm !== undefined) {
        if (
          typeof input.meterSizeMm !== 'number' ||
          !VALID_METER_SIZES.includes(input.meterSizeMm as CoctWaterMeterSizeMm)
        ) {
          throw new Error(
            `Unsupported meterSizeMm: ${String(input.meterSizeMm)}. Expected one of ${VALID_METER_SIZES.join(', ')}.`
          );
        }
        meterSizeMm = input.meterSizeMm as CoctWaterMeterSizeMm;
      }

      const sanity = checkValuationSanityZar(input.marketValueZar);
      const sanityWarning = buildSanityWarning(input.marketValueZar, sanity);
      const capturedAt = new Date().toISOString();
      const traceKey = ctx.traceId || 'run';

      if (taxYear === '2025') {
        const zoning = resolveFy2025Zoning(category, input.zoning);
        const fy2025 = coctFY2025(input.marketValueZar, zoning);
        const annualRatesZar = Math.round(fy2025.monthlyPropertyRatesZar * 12);
        const utilitiesStatus = 'EXCLUDED' as const;
        const disclaimers = [
          'FY2025 City of Cape Town municipal property rates estimate based on published valuation bands; excludes indigent, pensioner, and special-rating-area levies.',
          'Municipal property rates are zero-rated (0% VAT) under South African VAT law.',
        ];

        const evidence: EvidenceItem[] = [
          {
            id: `ev-coct-rates-${traceKey}-2025-${category}`,
            tier: 0,
            source: 'computed-coct-municipal-rates',
            sourceUrl: COCT_RATES_SOURCE_URL,
            toolName: 'coct_municipal_rates',
            capturedAt,
            geometryType: 'none',
            confidence: 'high',
            assertions: [
              'Tax Year: FY2025',
              `Category: ${category} (${fy2025.band.name})`,
              `Market Value: ${formatZar(fy2025.valuationZar)}`,
              `Exempt Value: ${formatZar(fy2025.exemptValueZar)}`,
              `Rateable Value: ${formatZar(fy2025.taxableValueZar)}`,
              `Monthly Rates: ${formatZar(fy2025.monthlyPropertyRatesZar)}`,
              `Annual Rates: ${formatZar(annualRatesZar)}`,
              `Utilities Status: ${utilitiesStatus}`,
              ...(sanityWarning ? [`Warning: ${sanityWarning}`] : []),
              ...disclaimers,
            ],
          },
        ];

        const summaryLines = [
          'City of Cape Town Municipal Rates Estimate (FY2025):',
          `- Category: ${category} (${fy2025.band.name})`,
          `- Market Value: ${formatZar(fy2025.valuationZar)}`,
          `- Residential Exemption: ${formatZar(fy2025.exemptValueZar)}`,
          `- Rateable Value: ${formatZar(fy2025.taxableValueZar)}`,
          `- Monthly Rates: ${formatZar(fy2025.monthlyPropertyRatesZar)}`,
          `- Annual Rates (est.): ${formatZar(annualRatesZar)}`,
          `- Utilities Status: ${utilitiesStatus}`,
          ...(sanityWarning ? [`- Sanity Warning: ${sanityWarning}`] : []),
          ...disclaimers.map((d) => `- Note: ${d}`),
        ];

        return {
          content: [
            {
              type: 'json',
              data: {
                marketValueZar: fy2025.valuationZar,
                category,
                taxYear: '2025' as const,
                exemptValueZar: fy2025.exemptValueZar,
                rateableValueZar: fy2025.taxableValueZar,
                monthlyRatesZar: fy2025.monthlyPropertyRatesZar,
                annualRatesZar,
                utilitiesStatus,
                disclaimers,
                sanity,
                sanityWarning,
                fy2025,
              },
            },
            {
              type: 'text',
              text: summaryLines.join('\n'),
            },
          ],
          evidence,
        };
      }

      // Always enforce the compile-time ANNEXURE6_FIXED_UTILITIES_VERIFIED flag;
      // never allow tool input to override annexure6FixedVerified to true.
      const rates = computeCoctRates({
        marketValueZar: input.marketValueZar,
        category,
        meterSizeMm,
        includeFixedUtilities: Boolean(input.includeFixedUtilities),
        annexure6FixedVerified: ANNEXURE6_FIXED_UTILITIES_VERIFIED,
        taxYear: '2026_27_POST_SAPOA',
      });

      const evidence: EvidenceItem[] = [
        {
          id: `ev-coct-rates-${traceKey}-2026_27-${category}`,
          tier: 0,
          source: 'computed-coct-municipal-rates',
          sourceUrl: COCT_RATES_SOURCE_URL,
          toolName: 'coct_municipal_rates',
          capturedAt,
          geometryType: 'none',
          confidence: 'high',
          assertions: [
            'Tax Year: FY2026/27 post-SAPOA',
            `Category: ${rates.category}`,
            `Market Value: ${formatZar(rates.marketValueZar)}`,
            `Exempt Value: ${formatZar(rates.exemptValueZar)}`,
            `Rateable Value: ${formatZar(rates.rateableValueZar)}`,
            `Rate Factor: ${rates.rateFactor}`,
            `Monthly Rates: ${formatZar(rates.monthlyRatesZar)}`,
            `Annual Rates: ${formatZar(rates.annualRatesZar)}`,
            `Utilities Status: ${rates.utilitiesStatus}`,
            ...(sanityWarning ? [`Warning: ${sanityWarning}`] : []),
            ...rates.disclaimers,
          ],
        },
      ];

      const summaryLines = [
        'City of Cape Town Municipal Rates Estimate (FY2026/27 post-SAPOA):',
        `- Category: ${rates.category}`,
        `- Market Value: ${formatZar(rates.marketValueZar)}`,
        `- Exemption Applied: ${formatZar(rates.exemptValueZar)}${rates.rebateCapExceeded ? ' (residential exemption cap exceeded)' : ''}`,
        `- Rateable Value: ${formatZar(rates.rateableValueZar)}`,
        `- Rate Factor: ${rates.rateFactor}`,
        `- Monthly Rates: ${formatZar(rates.monthlyRatesZar)}`,
        `- Annual Rates: ${formatZar(rates.annualRatesZar)}`,
        `- Utilities Status: ${rates.utilitiesStatus}`,
        ...(sanityWarning ? [`- Sanity Warning: ${sanityWarning}`] : []),
        ...rates.disclaimers.map((d) => `- Note: ${d}`),
      ];

      return {
        content: [
          {
            type: 'json',
            data: {
              ...rates,
              sanity,
              sanityWarning,
            },
          },
          {
            type: 'text',
            text: summaryLines.join('\n'),
          },
        ],
        evidence,
      };
    },
  };
}
