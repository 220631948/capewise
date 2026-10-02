/**
 * ============================================================
 * FILE: src/agent-core/tools/planningPrescreen.ts
 * PURPOSE:
 *   Agent-core tool for statutory development pre-screening against the
 *   City of Cape Town Municipal Planning By-Law (MPBL) and Development
 *   Management Scheme (DMS). Evaluates proposed floor area (FAR), building
 *   height, coverage, setbacks, and parking requirements.
 *
 * RESPONSIBILITIES:
 *   - Validate input parcel and development proposal parameters
 *   - Execute PlanningScreeningService.evaluateProposal
 *   - Produce structured ToolResult with statutory compliance verdicts
 *   - Emit Tier-1 evidence item stamped with CoCT DMS policy references
 *
 * ARCHITECTURE ROLE:
 *   Registered in agent-core tool registry as 'planning_prescreen';
 *   executed by LLM planner and deterministic intent routers for
 *   statutory due diligence and departure screening.
 *
 * KEY ELEMENTS:
 *   - PlanningPrescreenInput interface
 *   - planningPrescreenTool: CapeWiseTool implementation
 *
 * DEPENDENCIES:
 *   - @/services/planning/PlanningScreeningService
 *   - @/types/planning (DevelopmentProposalInput)
 *   - @/types/spatial (ErfRecord)
 *   - ../types (CapeWiseTool, ToolResult, AgentToolContext, EvidenceItem)
 *
 * DATA FLOW:
 *   Input:
 *     parcelId, zoningCode, proposedUse, proposedGlaSqm, proposedHeightMeters,
 *     optional parkingBays, optional parcelAreaSqm
 *   Output:
 *     ToolResult with ScreeningAssessment JSON, human-readable summary,
 *     and statutory evidence items
 *
 * CHANGE NOTES:
 *   - 2026-10-01: Created for CapeWise Urban Intelligence Expansion (Feature 1).
 *
 * AI AGENT NOTES:
 *   - Strictly enforce non-fiction: all statutory limits originate from DMS schedules.
 *   - Outputs must state advisory disclaimers and cite relevant MPBL sections.
 * ============================================================
 */

import { PlanningScreeningService } from '@/services/planning/PlanningScreeningService';
import type { DevelopmentProposalInput } from '@/types/planning';
import type { ErfRecord } from '@/types/spatial';
import type {
  AgentToolContext,
  CapeWiseTool,
  EvidenceItem,
  ToolResult,
} from '../types';

export interface PlanningPrescreenInput {
  parcelId: string;
  erfNumber?: string;
  zoningCode: string;
  proposedUse: 'residential' | 'commercial' | 'mixed_use' | 'industrial' | 'community';
  proposedGlaSqm: number;
  proposedHeightMeters: number;
  proposedParkingBays?: number;
  proposedUnits?: number;
  parcelAreaSqm?: number;
  suburb?: string;
}

export const planningPrescreenTool: CapeWiseTool<PlanningPrescreenInput> = {
  name: 'planning_prescreen',
  description:
    'Evaluate statutory zoning, FAR, height, and setback compliance for a development proposal under City of Cape Town Development Management Scheme (DMS).',
  inputSchema: {
    type: 'object',
    properties: {
      parcelId: { type: 'string' },
      erfNumber: { type: 'string' },
      zoningCode: { type: 'string' },
      proposedUse: {
        type: 'string',
        enum: ['residential', 'commercial', 'mixed_use', 'industrial', 'community']
      },
      proposedGlaSqm: { type: 'number', minimum: 1 },
      proposedHeightMeters: { type: 'number', minimum: 1 },
      proposedParkingBays: { type: 'number', minimum: 0 },
      proposedUnits: { type: 'number', minimum: 1 },
      parcelAreaSqm: { type: 'number', minimum: 10 },
      suburb: { type: 'string' }
    },
    required: ['parcelId', 'zoningCode', 'proposedUse', 'proposedGlaSqm', 'proposedHeightMeters'],
  },
  tier: 'planning',
  costEstimateCent: 0,
  requiresAuth: true,
  egress: [],
  handler: (input, ctx: AgentToolContext): ToolResult => {
    if (!input.parcelId) {
      throw new Error('parcelId is required for planning pre-screening');
    }
    if (!input.zoningCode) {
      throw new Error('zoningCode is required for planning pre-screening');
    }

    const erfNumber = input.erfNumber || input.parcelId.replace(/^cct-/, '');
    const parcelRecord: ErfRecord = {
      id: input.parcelId,
      erfNumber,
      zoning: input.zoningCode,
      zoningCategory: input.zoningCode.slice(0, 2),
      areaSqm: input.parcelAreaSqm || 500,
      suburb: input.suburb || 'Cape Town Metro',
      allotmentArea: input.suburb || 'Cape Town Metro',
    };

    const proposal: DevelopmentProposalInput = {
      proposedLandUse:
        input.proposedUse === 'residential' ? 'Residential Multi-Unit'
        : input.proposedUse === 'commercial' ? 'Commercial Office'
        : input.proposedUse === 'mixed_use' ? 'Mixed Use'
        : input.proposedUse === 'industrial' ? 'Industrial'
        : 'Community Facility',
      estimatedFloorAreaM2: input.proposedGlaSqm,
      proposedHeightM: input.proposedHeightMeters,
      estimatedUnits: input.proposedUnits,
      parkingBaysProvided: input.proposedParkingBays,
    };

    const tenantId = ctx.tenantId || 'capewise-default';
    const assessment = PlanningScreeningService.evaluateProposal(parcelRecord, proposal, tenantId);

    const departures = assessment.ruleEvaluations.filter(r => r.status === 'constraint_identified');
    const isCompliant = departures.length === 0;

    const summaryText = isCompliant
      ? `Statutory pre-screen for Erf ${erfNumber} (${input.zoningCode}): Proposal is FULLY COMPLIANT with standard DMS parameters.`
      : `Statutory pre-screen for Erf ${erfNumber} (${input.zoningCode}): IDENTIFIED ${departures.length} STATUTORY CONSTRAINT(S):\n` +
        departures.map(d => `• ${d.ruleName}: Proposed ${d.proposedValue} vs Permissible ${d.thresholdValue}. ${d.recommendedFollowUp}`).join('\n');

    const evidence: EvidenceItem = {
      id: `${ctx.traceId}:planning_prescreen:${input.parcelId}`,
      source: 'coct_dms_bylaw',
      sourceUrl: 'https://www.capetown.gov.za/City-Connect/Apply/Planning-and-building-development/Zoning-and-land-use',
      toolName: 'planning_prescreen',
      capturedAt: new Date().toISOString(),
      geometryType: 'point',
      confidence: 'high',
      tier: 1,
      assertions: [
        `Statutory screening evaluated under CoCT MPBL DMS for ${input.zoningCode}`,
        `Overall status: ${assessment.overallStatus}`,
        ...departures.map(d => `Departure required: ${d.ruleName} (${d.thresholdValue})`),
      ],
    };

    return {
      content: [
        { type: 'json', data: assessment },
        { type: 'text', text: summaryText },
      ],
      evidence: [evidence],
    };
  },
};
