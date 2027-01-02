/**
 * ============================================================
 * FILE: src/agent-core/tools/geminiAreaSummary.ts
 * PURPOSE:
 *   Pure TypeScript agent-core tool for Gemini Area Summary synthesis.
 *   Validates EPSG:4326 parcel coordinates and delegates synthesis to
 *   the injected `AgentEngineDeps.areaSummary` server callback so
 *   agent-core stays free of Express, Firebase, and `@google/genai`.
 *
 * RESPONSIBILITIES:
 *   - Validate center [lon,lat] EPSG:4326 + range guards + Null-Island rejection
 *   - Fail explicitly when `deps.areaSummary` is not wired
 *   - Invoke `deps.areaSummary(input, ctx)` and emit both a readable `text`
 *     block (for `AgentEngine.answerFromSteps`) and a structured `json` block
 *   - Emit Tier-2 synthesis evidence alongside grounded Tier-0/Tier-1
 *     citations from `evidenceTable`
 *
 * ARCHITECTURE ROLE:
 *   Registered as `gemini_area_summary` in `src/agent-core/tools/registry.ts`
 *   via `createGeminiAreaSummaryTool(deps)`. Analytics tier, zero-cent,
 *   auth-gated, zero direct egress.
 *
 * KEY ELEMENTS:
 *   - GEMINI_AREA_SUMMARY_INPUT_SCHEMA
 *   - GeminiAreaSummaryInput
 *   - createGeminiAreaSummaryTool(deps)
 *
 * DEPENDENCIES:
 *   - ../types only
 *
 * DATA FLOW:
 *   Input:
 *     center [lon,lat], erfNumber?, parcelRef?, include?
 *   Output:
 *     ToolResult containing human-readable narrative `text`, structured
 *     `json` summary payload, and Tier-0/Tier-1/Tier-2 EvidenceItem[]
 *
 * CHANGE NOTES:
 *   - 2026-09-13: migrated from evidenceHash/evidencePacketId to
 *     references (center + erfNumber/parcelRef/include); evidenceHash
 *     is server-derived, clients never craft it (areaSummary.ts Q3)
 *   - 2027-01-01: refactored into createGeminiAreaSummaryTool(deps) using
 *     injected deps.areaSummary; emits readable text + json and fails
 *     explicitly when unwired instead of returning a JSON redirect stub.
 *
 * AI AGENT NOTES:
 *   - EPSG:4326 [lon,lat]; reject Null Island [0,0] before synthesis
 *   - Never import Express, Firebase, or @google/genai inside src/agent-core/
 *   - Retain statutory advisory disclaimer and label AI interpretation Tier-2
 * ============================================================
 */
import type {
  AgentEngineDeps,
  AgentToolContext,
  AreaSummaryInput,
  AreaSummaryResult,
  CapeWiseTool,
  EvidenceItem,
  ToolResult,
} from '../types';

export type GeminiAreaSummaryInput = AreaSummaryInput;

export const GEMINI_AREA_SUMMARY_INPUT_SCHEMA: Record<string, unknown> = {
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
      description:
        'Optional evidence sections to include (parcel, zoning, osm, environmental, valuation, demographics)',
    },
  },
  required: ['center'],
};

const STATUTORY_ADVISORY_DISCLAIMER =
  'Advisory: AI-generated insights are indicative and advisory. Always verify against official municipal certificates.';

function formatAreaSummaryText(summary: AreaSummaryResult): string {
  const sections: string[] = [];
  if (summary.warning) {
    sections.push(`Notice: ${summary.warning}`);
  }
  if (summary.facts?.trim()) {
    sections.push(`Facts: ${summary.facts.trim()}`);
  }
  if (summary.interpretation?.trim()) {
    sections.push(`AI Interpretation (Tier-2 advisory): ${summary.interpretation.trim()}`);
  }
  if (Array.isArray(summary.unavailable) && summary.unavailable.length > 0) {
    sections.push(`Unavailable: ${summary.unavailable.join(', ')}`);
  }
  if (sections.length === 0) {
    sections.push('Area summary synthesis completed with no narrative details.');
  }
  sections.push(STATUTORY_ADVISORY_DISCLAIMER);
  return sections.join('\n\n');
}

function buildAreaSummaryEvidence(
  summary: AreaSummaryResult,
  lon: number,
  lat: number,
  ctx: AgentToolContext,
  capturedAt: string,
): EvidenceItem[] {
  const evidence: EvidenceItem[] = [];
  const seenGrounded = new Set<string>();

  for (const row of summary.evidenceTable ?? []) {
    if ((row.tier === 0 || row.tier === 1) && row.sourceId) {
      const key = `${row.tier}:${row.sourceId}`;
      if (!seenGrounded.has(key)) {
        seenGrounded.add(key);
        evidence.push({
          id: `${ctx.traceId}:area-summary:${row.sourceId}`,
          source: row.sourceId,
          sourceUrl: '',
          toolName: 'gemini_area_summary',
          capturedAt,
          geometryType: 'point',
          confidence: row.tier === 0 ? 'high' : 'medium',
          tier: row.tier,
          assertions: [row.claim || `Verified Tier-${row.tier} ${row.sourceId} evidence.`],
        });
      }
    }
  }

  evidence.push({
    id: `${ctx.traceId}:ai-summary-${lon.toFixed(4)}-${lat.toFixed(4)}`,
    source: 'gemini-area-summary',
    sourceUrl: '',
    toolName: 'gemini_area_summary',
    capturedAt,
    geometryType: 'point',
    confidence: 'low',
    tier: 2,
    assertions: [
      summary.fallback
        ? 'Tier-2 deterministic fallback summary; verify facts against Tier-0/1 municipal records.'
        : 'Tier-2 AI-generated area interpretation grounded in server-derived Tier-0/1 evidence.',
    ],
  });

  return evidence;
}

export function createGeminiAreaSummaryTool(
  deps: AgentEngineDeps,
): CapeWiseTool<GeminiAreaSummaryInput> {
  return {
    name: 'gemini_area_summary',
    description: 'Synthesise parcel area summary via server-derived evidence references.',
    inputSchema: GEMINI_AREA_SUMMARY_INPUT_SCHEMA,
    tier: 'analytics',
    costEstimateCent: 0,
    requiresAuth: true,
    egress: [],
    handler: async (input, ctx: AgentToolContext): Promise<ToolResult> => {
      if (!input?.center || !Array.isArray(input.center) || input.center.length !== 2) {
        throw new Error('SpatialBoundaryFailure: gemini_area_summary center must be [lon,lat] in EPSG:4326.');
      }
      const [lon, lat] = input.center;
      if (
        !Number.isFinite(lon) ||
        !Number.isFinite(lat) ||
        lon < -180 ||
        lon > 180 ||
        lat < -90 ||
        lat > 90
      ) {
        throw new Error('SpatialBoundaryFailure: gemini_area_summary center out of EPSG:4326 range.');
      }
      if (Math.abs(lon) < 0.001 && Math.abs(lat) < 0.001) {
        throw new Error('SpatialThresholdFailure: Null-Island [0,0] rejected.');
      }
      if (!deps.areaSummary) {
        throw new Error('gemini_area_summary is not wired: deps.areaSummary is missing');
      }

      const summary = await deps.areaSummary(
        {
          center: [lon, lat],
          erfNumber: input.erfNumber,
          parcelRef: input.parcelRef,
          include: input.include,
        },
        ctx,
      );

      const capturedAt = deps.now().toISOString();
      const text = formatAreaSummaryText(summary);
      const evidence = buildAreaSummaryEvidence(summary, lon, lat, ctx, capturedAt);

      return {
        content: [
          { type: 'text', text },
          {
            type: 'json',
            data: {
              center: [lon, lat],
              erfNumber: input.erfNumber ?? null,
              parcelRef: input.parcelRef ?? null,
              include: input.include ?? null,
              summary,
            },
          },
        ],
        evidence,
        annotations: {
          model: summary.model ?? null,
          cache: Boolean(summary.cache),
          fallback: Boolean(summary.fallback),
          quarantined: Boolean(summary.quarantined),
          evidenceHash: summary.evidenceHash ?? null,
        },
      };
    },
  };
}