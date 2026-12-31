/**
 * ============================================================
 * FILE: src/agent-core/tools/bylawRagSearch.ts
 * PURPOSE:
 *   Pure TypeScript agent-core tool that searches City of Cape Town
 *   DMS 2015, MPBL 2015, and SPLUMA 2013 statutory clauses alongside
 *   tenant-scoped workspace notes, field observations, and inspections
 *   via an injected `AgentEngineDeps.bylawRagSearch` callback.
 *
 * RESPONSIBILITIES:
 *   - Validate query string and optional EPSG:4326 center coordinates
 *     (rejecting Null Island [0, 0] and out-of-range coordinates)
 *   - Delegate retrieval to `deps.bylawRagSearch(input, ctx)` so
 *     agent-core remains 100% free of Express, Firebase, and SQL imports
 *   - Emit Tier-1 `EvidenceItem` citations for every matched statutory
 *     clause and scrubbed workspace record
 *
 * ARCHITECTURE ROLE:
 *   Registered as `bylaw_rag_search` in `src/agent-core/tools/registry.ts`
 *   and planned by `src/agent-core/planner/deterministicPlanner.ts` for
 *   `bylaw_rag_inquiry` queries.
 *
 * KEY ELEMENTS:
 *   - createBylawRagSearchTool(deps): CapeWiseTool<BylawRagSearchInput>
 *
 * DEPENDENCIES:
 *   - ../types (pure TypeScript types only)
 *
 * DATA FLOW:
 *   Input: BylawRagSearchInput { query, zoningCodes?, sectionRef?, erfNumber?, center?, radiusMeters? }
 *   Output: ToolResult with cited prose, structured JSON hits, and Tier-1 EvidenceItem[]
 *
 * CHANGE NOTES:
 *   - Created for zero-extension PostgreSQL lexical RAG for bylaws and notes.
 *
 * AI AGENT NOTES:
 *   - Zero external egress (`egress: []`); retrieval runs against local
 *     PostgreSQL or Firestore via server-side dependency injection.
 *   - Never import Express, Firebase, or pg/drizzle inside src/agent-core/.
 * ============================================================
 */

import type {
  AgentEngineDeps,
  AgentToolContext,
  BylawRagSearchInput,
  CapeWiseTool,
  EvidenceItem,
  ToolResult,
} from '../types';

function assertValidCenter(center?: [number, number]): void {
  if (!center) return;
  if (!Array.isArray(center) || center.length !== 2) {
    throw new Error('center must be a [longitude, latitude] pair in EPSG:4326');
  }
  const [lng, lat] = center;
  if (!Number.isFinite(lng) || !Number.isFinite(lat) || lng < -180 || lng > 180 || lat < -90 || lat > 90) {
    throw new Error('center coordinates out of EPSG:4326 bounds');
  }
  if (Math.abs(lng) < 0.001 && Math.abs(lat) < 0.001) {
    throw new Error('SpatialThresholdFailure: Null-Island [0, 0] coordinates rejected');
  }
}

export function createBylawRagSearchTool(
  deps: AgentEngineDeps
): CapeWiseTool<BylawRagSearchInput> {
  return {
    name: 'bylaw_rag_search',
    description:
      'Search City of Cape Town DMS 2015, MPBL 2015, and SPLUMA statutory clauses plus tenant-scoped parcel notes, field observations, and inspections.',
    inputSchema: {
      type: 'object',
      required: ['query'],
      properties: {
        query: { type: 'string', description: 'Keyword or statutory search query' },
        zoningCodes: {
          type: 'array',
          items: { type: 'string' },
          description: 'Optional DMS 2015 zoning codes (e.g. SR1, GR2, GB1, MU1)',
        },
        sectionRef: {
          type: 'string',
          description: 'Optional statutory section reference (e.g. Section 99, Section 42, Item 21)',
        },
        erfNumber: { type: 'string', description: 'Optional erf/parcel number for tenant notes lookup' },
        suburb: { type: 'string', description: 'Optional suburb name' },
        center: {
          type: 'array',
          items: { type: 'number' },
          minItems: 2,
          maxItems: 2,
          description: 'Optional EPSG:4326 [longitude, latitude] center for proximity search',
        },
        radiusMeters: {
          type: 'number',
          description: 'Optional proximity radius in meters around center',
        },
        includeBylaws: { type: 'boolean' },
        includeWorkspaceNotes: { type: 'boolean' },
        limit: { type: 'number' },
      },
    },
    tier: 'planning',
    costEstimateCent: 0,
    requiresAuth: true,
    egress: [],
    handler: async (
      input: BylawRagSearchInput,
      ctx: AgentToolContext
    ): Promise<ToolResult> => {
      if (!deps.bylawRagSearch) {
        throw new Error('bylaw_rag_search is not wired: deps.bylawRagSearch is missing');
      }
      const query = typeof input?.query === 'string' ? input.query.trim() : '';
      if (!query) {
        throw new Error('query is required for bylaw_rag_search');
      }
      assertValidCenter(input.center);

      const ragResult = await deps.bylawRagSearch(
        {
          ...input,
          query,
        },
        ctx
      );

      const capturedAt = deps.now().toISOString();
      const evidence: EvidenceItem[] = [];

      for (const clause of ragResult.clauses) {
        const isVerifiedActive = clause.verificationStatus === 'verified';
        const effectiveSuffix = clause.effectiveDate ? `, effective ${clause.effectiveDate}` : '';
        const provenanceTag = clause.amendmentSource ? ` [${clause.amendmentSource}]` : '';
        const statusTag = isVerifiedActive
          ? ''
          : ` [${clause.verificationStatus ?? 'unverified'}]`;

        evidence.push({
          id: `${ctx.traceId}:bylaw:${clause.clauseCode}`,
          source: `${clause.instrument} ${clause.sectionNumber}`,
          sourceUrl: clause.sourceUrl,
          toolName: 'bylaw_rag_search',
          capturedAt,
          geometryType: 'none',
          confidence: isVerifiedActive ? 'high' : 'medium',
          tier: 1,
          assertions: [
            `${clause.instrument} ${clause.sectionNumber} (${clause.title}${effectiveSuffix})${provenanceTag}${statusTag}: ${clause.excerpt}`,
          ],
        });
      }

      for (const rec of ragResult.workspaceRecords) {
        const hasPoint = typeof rec.lat === 'number' && typeof rec.lng === 'number';
        evidence.push({
          id: `${ctx.traceId}:workspace:${rec.recordType}:${rec.id}`,
          source: `workspace-${rec.recordType}`,
          sourceUrl: `capewise://workspace/${rec.recordType}/${rec.id}`,
          toolName: 'bylaw_rag_search',
          capturedAt,
          geometryType: hasPoint ? 'point' : 'none',
          confidence: 'medium',
          tier: 1,
          assertions: [
            `Erf ${rec.propertyId} [${rec.recordType}] ${rec.title}: ${rec.excerpt}`,
          ],
        });
      }

      const summaryParts: string[] = [];
      if (ragResult.clauses.length > 0) {
        const clauseSummary = ragResult.clauses
          .slice(0, 4)
          .map((c) => {
            const eff = c.effectiveDate ? ` [effective ${c.effectiveDate}]` : '';
            const status =
              c.verificationStatus && c.verificationStatus !== 'verified'
                ? ` [${c.verificationStatus}]`
                : '';
            return `• ${c.instrument} ${c.sectionNumber} (${c.title})${eff}${status}: ${c.excerpt}`;
          })
          .join('\n');
        summaryParts.push(`Matched ${ragResult.clauses.length} statutory clause(s):\n${clauseSummary}`);
      }
      if (ragResult.workspaceRecords.length > 0) {
        const noteSummary = ragResult.workspaceRecords
          .slice(0, 4)
          .map((r) => `• [${r.recordType}] Erf ${r.propertyId} — ${r.title}: ${r.excerpt}`)
          .join('\n');
        summaryParts.push(`Matched ${ragResult.workspaceRecords.length} workspace record(s):\n${noteSummary}`);
      }
      if (summaryParts.length === 0) {
        summaryParts.push(`No statutory clauses or tenant workspace notes matched "${query}".`);
      }

      return {
        content: [
          { type: 'text', text: summaryParts.join('\n\n') },
          { type: 'json', data: ragResult },
        ],
        evidence,
        annotations: {
          backend: ragResult.backend,
          latencyMs: ragResult.latencyMs,
          clauseCount: ragResult.clauses.length,
          workspaceRecordCount: ragResult.workspaceRecords.length,
        },
      };
    },
  };
}
