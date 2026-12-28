/**
 * ============================================================
 * FILE: src/agent-core/tools/taxUdzSimulator.ts
 * PURPOSE:
 *   Agent-core tool for calculating SARS Section 13quat Urban Development
 *   Zone (UDZ) tax amortization schedules, accelerated depreciation allowances,
 *   and spatial parcel eligibility within the City of Cape Town.
 *
 * RESPONSIBILITIES:
 *   - Validate coordinates [lon, lat] and reject Null-Island [0,0]
 *   - Check property eligibility against CoCT UDZ demarcations
 *   - Calculate multi-year accelerated depreciation schedules (5, 7, or 11 years)
 *   - Compute corporate or personal tax savings and Net Present Value (NPV)
 *   - Emit Tier-0 computed evidence items with authoritative statutory citations
 *
 * ARCHITECTURE ROLE:
 *   Registered in src/agent-core/tools/registry.ts as 'tax_udz_simulator';
 *   executed by agent planner and intelligence rail for property financial analysis.
 *
 * KEY ELEMENTS:
 *   - TaxUdzSimulatorInput interface
 *   - createTaxUdzSimulatorTool factory
 *
 * DEPENDENCIES:
 *   - ../types (CapeWiseTool, ToolResult, AgentToolContext, AgentEngineDeps, EvidenceItem)
 *   - ../../services/tax/UdzTaxService
 *   - ../../types/tax (UdzProjectType, assertValidWgs84Coord)
 *
 * DATA FLOW:
 *   Input:
 *     capexZar: number, projectType: UdzProjectType, coord?: [lon, lat],
 *     marginalTaxRatePercent?: number, discountRatePercent?: number
 *   Output:
 *     ToolResult with amortization schedules, tax savings, eligibility, and EvidenceItem[]
 *
 * CHANGE NOTES:
 *   - 2026-09-14: Created for Antigravity Boost Product Evolution.
 *   - 2026-09-14 (Review Hardening): Added acquisitionMode support for Section 13quat(3B)
 *     developer deemed cost ratios (55% new, 30% refurbishment).
 *   - 2026-11-11 (S13quat Schedule Correction): Comment aligned to corrected statutory
 *     schedules (5, 7, or 11 years).
 *
 * AI AGENT NOTES:
 *   - Cost is 0 cents (deterministic statutory computation).
 *   - Output is strictly advisory per SARS guidelines.
 * ============================================================
 */

import type {
  AgentEngineDeps,
  AgentToolContext,
  CapeWiseTool,
  EvidenceItem,
  ToolResult,
} from '../types';
import { UdzTaxService } from '../../services/tax/UdzTaxService';
import { SARS_UDZ_METADATA } from '../../data/coctUdzBoundaries';
import { UdzProjectType, UdzAcquisitionMode, assertValidWgs84Coord } from '../../types/tax';

export interface TaxUdzSimulatorInput {
  capexZar: number;
  projectType: UdzProjectType;
  acquisitionMode?: UdzAcquisitionMode;
  coord?: [number, number]; // [longitude, latitude]
  marginalTaxRatePercent?: number;
  discountRatePercent?: number;
  parcelId?: string;
  erfNumber?: string;
}

export function createTaxUdzSimulatorTool(_deps: AgentEngineDeps): CapeWiseTool {
  return {
    name: 'tax_udz_simulator',
    description: `Calculate ${SARS_UDZ_METADATA.sarsSectionLabel} accelerated tax depreciation and evaluate CoCT Urban Development Zone (UDZ) spatial eligibility.`,
    costEstimateCent: 0,
    tier: 'spatial',
    requiresAuth: false,
    egress: [],
    inputSchema: {
      type: 'object',
      properties: {
        capexZar: {
          type: 'number',
          description: 'Qualifying capital expenditure in South African Rand (ZAR).'
        },
        projectType: {
          type: 'string',
          enum: ['refurbishment', 'new_erection', 'low_cost_residential'],
          description: `Development project classification under ${SARS_UDZ_METADATA.sectionLabel}.`
        },
        coord: {
          type: 'array',
          items: { type: 'number' },
          description: 'Coordinates as [longitude, latitude] in EPSG:4326.'
        },
        marginalTaxRatePercent: {
          type: 'number',
          description: 'Investor marginal tax rate percent (default 27% corporate).'
        },
        discountRatePercent: {
          type: 'number',
          description: 'Discount rate percent for NPV calculation (default 10%).'
        },
        parcelId: { type: 'string', description: 'Optional CapeWise parcel identifier.' },
        erfNumber: { type: 'string', description: 'Optional Erf number.' }
      },
      required: ['capexZar', 'projectType']
    },
    handler: async (rawInput: unknown, ctx: AgentToolContext): Promise<ToolResult> => {
      const input = (rawInput ?? {}) as TaxUdzSimulatorInput;

      if (!input.capexZar || typeof input.capexZar !== 'number' || input.capexZar <= 0) {
        throw new Error('capexZar must be a positive numeric amount.');
      }

      if (!['refurbishment', 'new_erection', 'low_cost_residential'].includes(input.projectType)) {
        throw new Error("projectType must be 'refurbishment', 'new_erection', or 'low_cost_residential'.");
      }

      let eligibility = null;
      if (input.coord) {
        assertValidWgs84Coord(input.coord);
        eligibility = UdzTaxService.checkEligibility(input.coord);
      }

      const amortization = UdzTaxService.calculateAmortization({
        capexZar: input.capexZar,
        projectType: input.projectType,
        acquisitionMode: input.acquisitionMode,
        marginalTaxRatePercent: input.marginalTaxRatePercent,
        discountRatePercent: input.discountRatePercent
      });

      const evidence: EvidenceItem[] = [
        {
          id: `ev-tax-udz-${ctx.traceId ?? 'run'}-${input.projectType}`,
          tier: 0,
          source: 'computed-tax-udz',
          sourceUrl: SARS_UDZ_METADATA.urls.udzRequirements,
          toolName: 'tax_udz_simulator',
          capturedAt: new Date().toISOString(),
          geometryType: 'polygon',
          confidence: eligibility ? 'indicative' : 'high',
          assertions: [
            `Total Capex: R ${amortization.totalQualifyingCapexZar.toLocaleString()}`,
            `Total Tax Cash Savings: R ${amortization.totalTaxSavingsZar.toLocaleString()} (${amortization.marginalTaxRatePercent}% tax rate)`,
            `Net Present Value of Tax Shelter: R ${amortization.npvTaxSavingsZar.toLocaleString()} (${amortization.discountRatePercent}% discount rate)`,
            ...(eligibility
              ? [
                  eligibility.isEligible
                    ? `Property is WITHIN ${eligibility.zoneName} (${eligibility.boundaryQuality})`
                    : `Property is OUTSIDE UDZ (${eligibility.distanceMeters}m to nearest zone ${eligibility.nearestZoneName}; ${eligibility.boundaryQuality})`,
                  `Boundary Quality: ${eligibility.boundaryQuality}`,
                  `Provenance Note: ${eligibility.provenanceNote}`,
                ]
              : ['Spatial coordinates not provided'])
          ]
        }
      ];

      const textSummary = `${SARS_UDZ_METADATA.sarsSectionLabel} UDZ Tax Simulation:
• Project: ${amortization.projectType.toUpperCase()}
• Capex: R ${amortization.totalQualifyingCapexZar.toLocaleString()}
• Tax Savings: R ${amortization.totalTaxSavingsZar.toLocaleString()} over ${amortization.annualSchedule.length} years
• NPV of Tax Shelter: R ${amortization.npvTaxSavingsZar.toLocaleString()}
${eligibility ? `• Spatial Eligibility: ${eligibility.isEligible ? `ELIGIBLE (${eligibility.zoneName})` : `OUTSIDE UDZ (${eligibility.distanceMeters}m to ${eligibility.nearestZoneName})`} [${eligibility.boundaryQuality}]
• Provenance Note: ${eligibility.provenanceNote}` : ''}`;

      return {
        content: [
          {
            type: 'json',
            data: {
              amortization,
              eligibility
            }
          },
          {
            type: 'text',
            text: textSummary
          }
        ],
        evidence
      };
    }
  };
}
