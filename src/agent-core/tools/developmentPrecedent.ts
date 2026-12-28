/**
 * ============================================================
 * FILE: src/agent-core/tools/developmentPrecedent.ts
 * PURPOSE:
 *   Agent tool that queries the official City of Cape Town Building Plan
 *   Approvals 2014 to 2026 register (DATA-021) for a given erf number and
 *   suburb, returning statutory development precedent without inventing
 *   records or treating an empty register as clearance.
 *
 * RESPONSIBILITIES:
 *   - Accept { erfNumber|erfNo, suburb, parcelSg26? } and delegate to
 *     queryDevelopmentPrecedent using the engine's injected fetch.
 *   - Emit Tier-1 EvidenceItem ('cct-open-data') when the official register
 *     responds (TIER_1_OFFICIAL_REGISTER or NO_RECORD_ON_REGISTER).
 *   - Surface UPSTREAM_UNAVAILABLE transparently rather than fabricating zeros.
 *
 * ARCHITECTURE ROLE:
 *   Registered as 'development_precedent' in tools/registry.ts. Framework-free;
 *   uses relative imports and injected AgentEngineDeps.fetch.
 *
 * KEY ELEMENTS:
 *   - DevelopmentPrecedentToolInput
 *   - createDevelopmentPrecedentTool(deps): CapeWiseTool
 *
 * DEPENDENCIES:
 *   - ../types
 *   - ../../services/planning/developmentPrecedentService
 *
 * DATA FLOW:
 *   Input:  { erfNo / erfNumber, suburb, parcelSg26? }
 *   Output: ToolResult (summary text + JSON DevelopmentPrecedentResult + Tier-1 evidence)
 *
 * CHANGE NOTES:
 *   - 2026-12-06: Created for Beyond Limits Cycle 2 GeoAI vertical.
 *
 * AI AGENT NOTES:
 *   - Never widen erf lookup across suburbs; erfNumber + suburb must both be bound.
 *   - Egress host services6.arcgis.com is already in /api/proxy allowedDomains.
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
  BUILDING_PLAN_REGISTER_URL,
  DevelopmentPrecedentInputError,
  DevelopmentPrecedentUpstreamError,
  queryDevelopmentPrecedent,
} from '../../services/planning/developmentPrecedentService';

export interface DevelopmentPrecedentToolInput {
  erfNo?: string;
  erfNumber?: string;
  suburb?: string;
  parcelSg26?: string;
}

export function createDevelopmentPrecedentTool(
  deps: AgentEngineDeps
): CapeWiseTool<DevelopmentPrecedentToolInput> {
  return {
    name: 'development_precedent',
    description:
      'Query the official City of Cape Town Building Plan Approvals (2014–2026) register for an erf number and suburb.',
    inputSchema: {
      type: 'object',
      properties: {
        erfNo: { type: 'string', description: 'Parcel erf number (e.g. "20488-RE" or "1737")' },
        erfNumber: { type: 'string', description: 'Alias for erfNo' },
        suburb: { type: 'string', description: 'Official suburb name (e.g. "HUNTERS CREEK", "WOODSTOCK")' },
        parcelSg26: { type: 'string', description: 'Optional 26-char SG code for provenance' },
      },
    },
    tier: 'planning',
    costEstimateCent: 0,
    requiresAuth: true,
    egress: ['services6.arcgis.com'],
    handler: async (
      input,
      ctx: AgentToolContext
    ): Promise<ToolResult> => {
      const erfNumber = input.erfNumber ?? input.erfNo;
      const suburb = input.suburb;

      if (!erfNumber || !suburb) {
        return {
          content: [
            {
              type: 'text',
              text: 'Development precedent requires both erfNumber and suburb (erf numbers repeat across Cape Town suburbs).',
            },
            {
              type: 'json',
              data: {
                evidenceTier: 'UPSTREAM_UNAVAILABLE',
                reason: 'INVALID_PARCEL_IDENTITY',
                message: 'Both erfNumber and suburb are required to query the building-plan register.',
              },
            },
          ],
          evidence: [],
          claims: [],
        };
      }

      try {
        const result = await queryDevelopmentPrecedent(
          {
            parcelSg26: input.parcelSg26 ?? null,
            erfNumber,
            suburb,
          },
          {
            fetchImpl: deps.fetch,
            now: deps.now,
          }
        );

        const valueLabel =
          result.summary?.totalRecordedValueZar != null
            ? `, total recorded work value R${result.summary.totalRecordedValueZar.toLocaleString('en-ZA')}`
            : '';

        const summary =
          result.evidenceTier === 'TIER_1_OFFICIAL_REGISTER' && result.summary
            ? `Development precedent for Erf ${result.erfNumber ?? erfNumber} (${result.suburb ?? suburb}): ${result.summary.approvalCount} official approval(s) recorded (${result.summary.earliestSubmissionDate ?? 'n/a'} to ${result.summary.latestSubmissionDate ?? 'n/a'})${valueLabel}.`
            : result.evidenceTier === 'UPSTREAM_UNAVAILABLE'
              ? `Development precedent for Erf ${result.erfNumber ?? erfNumber} (${result.suburb ?? suburb}): UPSTREAM_UNAVAILABLE (${result.unavailableReason ?? 'unavailable'}).`
              : `Development precedent for Erf ${result.erfNumber ?? erfNumber} (${result.suburb ?? suburb}): NO_RECORD_ON_REGISTER (0 matching rows in Building Plan Approvals 2014–2026; absence of a record is not a refusal or compliance determination).`;

        const evidence: EvidenceItem[] =
          result.evidenceTier === 'UPSTREAM_UNAVAILABLE'
            ? []
            : [
                {
                  id: `${ctx.traceId}:development_precedent`,
                  source: 'cct-open-data',
                  sourceUrl: BUILDING_PLAN_REGISTER_URL,
                  toolName: 'development_precedent',
                  capturedAt: result.provenance.retrievedAt,
                  geometryType: 'none',
                  confidence: result.evidenceTier === 'TIER_1_OFFICIAL_REGISTER' ? 'high' : 'medium',
                  tier: 1,
                  assertions: [summary],
                },
              ];

        const claims =
          result.evidenceTier === 'TIER_1_OFFICIAL_REGISTER' &&
          result.summary &&
          evidence.length > 0
            ? [
                ...(result.summary.totalRecordedValueZar != null
                  ? [
                      {
                        id: `${ctx.traceId}:development_precedent:valuation`,
                        kind: 'valuation' as const,
                        summary: `Recorded building work value for Erf ${result.erfNumber ?? erfNumber} (${result.suburb ?? suburb}): R${result.summary.totalRecordedValueZar.toLocaleString('en-ZA')}`,
                        value: result.summary.totalRecordedValueZar,
                        unit: 'ZAR',
                        evidenceIds: [evidence[0].id],
                      },
                    ]
                  : []),
                ...(result.summary.totalRecordedAreaM2 != null &&
                result.summary.totalRecordedAreaM2 > 0
                  ? [
                      {
                        id: `${ctx.traceId}:development_precedent:area`,
                        kind: 'area' as const,
                        summary: `Recorded new building work area: ${result.summary.totalRecordedAreaM2} m²`,
                        value: result.summary.totalRecordedAreaM2,
                        unit: 'm2',
                        evidenceIds: [evidence[0].id],
                      },
                    ]
                  : []),
              ]
            : [];

        return {
          content: [
            { type: 'text', text: summary },
            { type: 'json', data: result },
          ],
          evidence,
          claims,
        };
      } catch (err) {
        if (err instanceof DevelopmentPrecedentInputError) {
          return {
            content: [
              { type: 'text', text: `Development precedent skipped: ${err.message}` },
              { type: 'json', data: { evidenceTier: 'UPSTREAM_UNAVAILABLE', reason: err.code, message: err.message } },
            ],
            evidence: [],
          };
        }
        if (err instanceof DevelopmentPrecedentUpstreamError) {
          throw new Error(`Development precedent register unavailable (${err.reason}): ${err.message}`, { cause: err });
        }
        throw err;
      }
    },
  };
}
