/**
 * ============================================================
 * FILE: src/agent-core/tools/geminiAreaSummary.ts
 * PURPOSE:
 *   Agent tool for Gemini Area Summary synthesis. This is a thin
 *   resolver under the "server-derive references" model: the client
 *   sends a parcel centroid and optional identifiers (erfNumber,
 *   parcelRef, include), and the server assembles the canonical
 *   evidence packet and evidenceHash. The tool never calls Gemini
 *   and never fabricates tariffs, coords, boundaries, or amenities.
 *
 * RESPONSIBILITIES:
 *   - Validate center [lon,lat] EPSG:4326 + range guards + Null-Island rejection
 *   - Resolve references to POST /api/gemini action=areaSummary
 *   - Emit Tier-2 evidence with source 'gemini-area-summary'
 *
 * ARCHITECTURE ROLE:
 *   Registered as gemini_area_summary. Final synthesis step in
 *   Phase 3 chains; respects budget + partial badges. Analytics tier,
 *   zero-cent, auth-gated, no egress.
 *
 * KEY ELEMENTS:
 *   - GeminiAreaSummaryInput, geminiAreaSummaryTool
 *
 * DEPENDENCIES:
 *   - ../types only
 *
 * DATA FLOW:
 *   Input:
 *     center [lon,lat], erfNumber?, parcelRef?, include?
 *   Output:
 *     ToolResult directing runtime to POST /api/gemini action=areaSummary
 *     with the passed references, plus a Tier-2 EvidenceItem
 *
 * CHANGE NOTES:
 *   - 2026-09-13: migrated from evidenceHash/evidencePacketId to
 *     references (center + erfNumber/parcelRef/include); evidenceHash
 *     is server-derived, clients never craft it (areaSummary.ts Q3)
 *   - Zero-cent estimate preserves 8-step budget headroom per review
 *
 * AI AGENT NOTES:
 *   - EPSG:4326 [lon,lat]; reject Null Island [0,0] before resolving
 *   - OSM strings untrusted; prompt sanitisation happens server-side
 * ============================================================
 */
import type {
  AgentEngineDeps,
  AgentToolContext,
  AreaSummaryResult,
  CapeWiseTool,
  EvidenceItem,
  ToolResult,
} from '../types';

export interface GeminiAreaSummaryInput {
  center: [number, number];
  erfNumber?: string;
  parcelRef?: string;
  include?: string[];
}

function isAbortError(err: unknown, signal?: AbortSignal): boolean {
  return Boolean(
    signal?.aborted ||
    (err instanceof Error && err.name === 'AbortError')
  );
}

function buildUnavailableResult(params: {
  status: 'unavailable' | 'quota-exceeded';
  center: [number, number];
  erfNumber?: string;
  parcelRef?: string;
  reason: string;
  message: string;
  generatedAt: string;
  quotaUsed?: number;
  quotaLimit?: number;
}): ToolResult {
  return {
    content: [
      {
        type: 'json',
        data: {
          status: params.status,
          center: params.center,
          erfNumber: params.erfNumber,
          parcelRef: params.parcelRef,
          reason: params.reason,
          message: params.message,
          generatedAt: params.generatedAt,
          ...(params.quotaUsed !== undefined ? { quotaUsed: params.quotaUsed } : {}),
          ...(params.quotaLimit !== undefined ? { quotaLimit: params.quotaLimit } : {}),
        },
      },
      {
        type: 'text',
        text: `Area summary ${params.status} for [${params.center[0].toFixed(4)}, ${params.center[1].toFixed(4)}]: ${params.message}`,
      },
    ],
    evidence: [],
  };
}

export function createGeminiAreaSummaryTool(
  deps?: Partial<AgentEngineDeps>
): CapeWiseTool<GeminiAreaSummaryInput> {
  const now = deps?.now ?? (() => new Date());
  return {
    name: 'gemini_area_summary',
    description: 'Synthesise parcel area summary via server-derived evidence references.',
    inputSchema: {
      type: 'object',
      properties: {
        center: {
          type: 'array',
          items: { type: 'number' },
          minItems: 2,
          maxItems: 2,
          description: '[lon,lat] EPSG:4326 parcel centroid',
        },
        erfNumber: { type: 'string', description: 'Optional CoCT erf identifier' },
        parcelRef: { type: 'string', description: 'Alternative parcel identifier' },
        include: {
          type: 'array',
          items: { type: 'string' },
          description: 'Optional evidence sections to include (parcel, zoning, osm, environmental, valuation, demographics)',
        },
      },
      required: ['center'],
    },
    tier: 'analytics',
    costEstimateCent: 0,
    requiresAuth: true,
    egress: [],
    handler: async (input, ctx: AgentToolContext): Promise<ToolResult> => {
      const [lon, lat] = input.center;
      if (!Number.isFinite(lon) || !Number.isFinite(lat) || lon < -180 || lon > 180 || lat < -90 || lat > 90) {
        throw new Error('SpatialBoundaryFailure: gemini_area_summary center out of EPSG:4326 range.');
      }
      if (Math.abs(lon) < 0.001 && Math.abs(lat) < 0.001) {
        throw new Error('SpatialThresholdFailure: Null-Island [0,0] rejected.');
      }

      const generatedAt = now().toISOString();
      if (!deps?.areaSummary) {
        return buildUnavailableResult({
          status: 'unavailable',
          center: [lon, lat],
          erfNumber: input.erfNumber,
          parcelRef: input.parcelRef,
          reason: 'adapter-not-wired',
          message: 'Area summary adapter is not wired in this runtime.',
          generatedAt,
        });
      }

      let summaryResult: AreaSummaryResult;
      try {
        summaryResult = await deps.areaSummary(
          {
            center: [lon, lat],
            erfNumber: input.erfNumber,
            parcelRef: input.parcelRef,
            include: input.include,
          },
          ctx
        );
      } catch (err: unknown) {
        if (isAbortError(err, ctx?.signal)) {
          throw err;
        }
        return buildUnavailableResult({
          status: 'unavailable',
          center: [lon, lat],
          erfNumber: input.erfNumber,
          parcelRef: input.parcelRef,
          reason: 'provider-error',
          message: err instanceof Error ? err.message : 'Area summary synthesis failed.',
          generatedAt,
        });
      }

      if (
        !summaryResult ||
        summaryResult.status === 'quota-exceeded' ||
        summaryResult.status !== 'available' ||
        summaryResult.fallback === true ||
        summaryResult.quarantined === true
      ) {
        const status = summaryResult?.status === 'quota-exceeded' ? 'quota-exceeded' : 'unavailable';
        return buildUnavailableResult({
          status,
          center: [lon, lat],
          erfNumber: input.erfNumber,
          parcelRef: input.parcelRef,
          reason:
            summaryResult?.reason ||
            (summaryResult?.quarantined
              ? 'citation-quarantined'
              : summaryResult?.fallback
                ? 'ai-fallback-active'
                : status),
          message:
            summaryResult?.message ||
            (status === 'quota-exceeded'
              ? 'Tenant daily AI summary quota exceeded.'
              : 'AI area summary unavailable without verified model synthesis.'),
          generatedAt: summaryResult?.generatedAt || generatedAt,
          quotaUsed: summaryResult?.quotaUsed,
          quotaLimit: summaryResult?.quotaLimit,
        });
      }

      const evidence: EvidenceItem = {
        id: `${ctx?.traceId || 'ai-summary'}:gemini-area-summary:${lon.toFixed(4)}:${lat.toFixed(4)}`,
        source: 'gemini-area-summary',
        sourceUrl: '',
        toolName: 'gemini_area_summary',
        capturedAt: summaryResult.generatedAt || now().toISOString(),
        geometryType: 'none',
        confidence: 'low',
        tier: 2,
        assertions: [
          `Tier-2 AI-generated area summary (${summaryResult.model || 'gemini-3-flash-preview'}${summaryResult.evidenceHash ? `, hash ${summaryResult.evidenceHash.slice(0, 12)}` : ''}); facts must cite Tier-0/1 evidence.`,
        ],
      };

      const proseParts: string[] = [];
      if (summaryResult.facts) proseParts.push(summaryResult.facts);
      if (summaryResult.interpretation) proseParts.push(summaryResult.interpretation);
      const summaryText =
        proseParts.join('\n\n') ||
        `Area summary generated for [${lon.toFixed(4)}, ${lat.toFixed(4)}].`;

      return {
        content: [
          {
            type: 'json',
            data: summaryResult,
          },
          {
            type: 'text',
            text: summaryText,
          },
        ],
        evidence: [evidence],
      };
    },
  };
}

export const geminiAreaSummaryTool: CapeWiseTool<GeminiAreaSummaryInput> = createGeminiAreaSummaryTool();