/**
 * ============================================================
 * FILE: src/agent-core/tools/bylawRagSearch.ts
 * PURPOSE:
 *   Pure TypeScript agent-core tool that performs hybrid statutory bylaw
 *   and tenant workspace RAG retrieval via the injected
 *   `AgentEngineDeps.bylawRagSearch` callback. Emits structured Tier-1
 *   `EvidenceItem` citations for every retrieved DMS 2015 / MPBL 2015 /
 *   SPLUMA 2013 / NHRA 1999 clause and tenant-scoped parcel note, field
 *   observation, inspection, or statutory dossier.
 *
 * RESPONSIBILITIES:
 *   - Validate query string and optional EPSG:4326 `[lng, lat]` coordinates
 *     (rejecting Null Island `[0, 0]` and out-of-range coordinates).
 *   - Delegate retrieval to `deps.bylawRagSearch(input, ctx)` with verified
 *     `ctx.tenantId` and `ctx.userId`.
 *   - Emit grounded Tier-1 `EvidenceItem[]` records and human-readable cited prose
 *     for both hybrid (`bylaws`/`workspace`) and lexical (`clauses`/`workspaceRecords`)
 *     retrieval responses.
 *   - Remain strictly pure TypeScript with zero Express, Firebase, or SQL imports.
 *
 * ARCHITECTURE ROLE:
 *   Registered as `'bylaw_rag_search'` in `src/agent-core/tools/registry.ts`
 *   and planned by `deterministicPlanner.ts` for `bylaw_rag_inquiry` queries.
 *
 * DEPENDENCIES:
 *   - ../types (type-only imports)
 *
 * AI AGENT NOTES:
 *   - Never import server/express/firebase/drizzle modules here.
 *   - Always propagate `ctx.traceId` into evidence IDs.
 * ============================================================
 */

import type {
  AgentEngineDeps,
  AgentToolContext,
  BylawRagSearchInput,
  CapeWiseTool,
  EvidenceItem,
  LngLat,
  ToolResult,
} from '../types';

const DEFAULT_STATUTORY_URL =
  'https://www.capetown.gov.za/Work%20and%20business/Planning-portal/Regulations-and-legislation/Municipal-Planning-By-law';

function validateCenter(center: LngLat | undefined): LngLat | undefined {
  if (!center) return undefined;
  if (!Array.isArray(center) || center.length !== 2) {
    throw new Error('Invalid center coordinates: expected [longitude, latitude] (EPSG:4326)');
  }
  const [lng, lat] = center;
  if (!Number.isFinite(lng) || !Number.isFinite(lat) || lng < -180 || lng > 180 || lat < -90 || lat > 90) {
    throw new Error('Invalid center coordinates: out of EPSG:4326 bounds');
  }
  if (Math.abs(lng) < 0.001 && Math.abs(lat) < 0.001) {
    throw new Error('SpatialThresholdFailure: Null-Island [0,0] coordinates rejected');
  }
  return [lng, lat];
}

export function createBylawRagSearchTool(
  deps: AgentEngineDeps
): CapeWiseTool<BylawRagSearchInput> {
  return {
    name: 'bylaw_rag_search',
    description:
      'Hybrid semantic, lexical, and spatial RAG search over Cape Town statutory bylaws (DMS 2015, MPBL 2015, SPLUMA 2013, NHRA 1999) and tenant-scoped parcel notes, field observations, inspections, and statutory dossiers.',
    inputSchema: {
      type: 'object',
      required: ['query'],
      properties: {
        query: { type: 'string', description: 'Natural language bylaw or parcel history inquiry' },
        zoningCodes: {
          type: 'array',
          items: { type: 'string' },
          description: 'Optional DMS 2015 zoning codes (e.g. SR1, GR2, GB1, MU1) to boost matching rules',
        },
        sectionRef: {
          type: 'string',
          description: 'Optional statutory section reference (e.g. Section 99, Section 42, Item 21)',
        },
        propertyId: { type: 'string', description: 'Optional erf number or parcel ID filter' },
        erfNumber: { type: 'string', description: 'Optional erf/parcel number for tenant notes lookup' },
        suburb: { type: 'string', description: 'Optional suburb name' },
        center: {
          type: 'array',
          items: { type: 'number' },
          minItems: 2,
          maxItems: 2,
          description: 'Optional EPSG:4326 [longitude, latitude] center for PostGIS ST_DWithin filtering',
        },
        radiusMeters: { type: 'number', description: 'Optional spatial search radius in metres' },
        includeBylaws: { type: 'boolean' },
        includeWorkspaceNotes: { type: 'boolean' },
        topK: { type: 'number', description: 'Maximum results per corpus (1-20)' },
        limit: { type: 'number', description: 'Alias for topK' },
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
      const query = typeof input?.query === 'string' ? input.query.trim() : '';
      if (!query) {
        throw new Error('bylaw_rag_search requires a non-empty query string');
      }

      const validCenter = validateCenter(input.center);
      if (!deps.bylawRagSearch) {
        return {
          content: [
            {
              type: 'text',
              text: 'Bylaw and workspace RAG retrieval is not wired in this runtime; confirm statutory clauses against the official City of Cape Town MPBL 2015 and DMS 2015.',
            },
          ],
          evidence: [],
        };
      }

      const resolvedPropertyId = input.propertyId ?? input.erfNumber;
      const resolvedTopK = input.topK ?? input.limit;

      const searchResult = await deps.bylawRagSearch(
        {
          ...input,
          query,
          center: validCenter,
          radiusMeters: input.radiusMeters,
          propertyId: resolvedPropertyId,
          erfNumber: input.erfNumber ?? input.propertyId,
          zoningCodes: input.zoningCodes,
          topK: resolvedTopK,
          limit: resolvedTopK,
        },
        ctx
      );

      const capturedAt = deps.now().toISOString();
      const evidence: EvidenceItem[] = [];
      const summaryLines: string[] = [];

      const hybridBylaws = searchResult.bylaws ?? [];
      const hybridWorkspace = searchResult.workspace ?? [];
      const lexicalClauses = searchResult.clauses ?? [];
      const lexicalWorkspace = searchResult.workspaceRecords ?? [];

      if (hybridBylaws.length > 0) {
        summaryLines.push('Statutory bylaw matches:');
        for (const hit of hybridBylaws) {
          const clauseLabel = hit.clauseRef || hit.id;
          summaryLines.push(`- [${hit.id}] ${clauseLabel} (${hit.title}): ${hit.excerpt.slice(0, 220)}`);
          evidence.push({
            id: `${ctx.traceId}:bylaw:${hit.id}`,
            source: hit.statute || 'COCT_STATUTORY_CORPUS',
            sourceUrl: hit.sourceUrl || DEFAULT_STATUTORY_URL,
            toolName: 'bylaw_rag_search',
            capturedAt,
            geometryType: 'none',
            confidence: 'high',
            tier: 1,
            assertions: [`[${hit.id}] ${clauseLabel}: ${hit.title}`],
          });
        }
      } else if (lexicalClauses.length > 0) {
        summaryLines.push(`Matched ${lexicalClauses.length} statutory clause(s):`);
        for (const clause of lexicalClauses) {
          summaryLines.push(
            `- ${clause.instrument} ${clause.sectionNumber} (${clause.title}): ${clause.excerpt.slice(0, 220)}`
          );
          evidence.push({
            id: `${ctx.traceId}:bylaw:${clause.clauseCode}`,
            source: `${clause.instrument} ${clause.sectionNumber}`,
            sourceUrl: clause.sourceUrl || DEFAULT_STATUTORY_URL,
            toolName: 'bylaw_rag_search',
            capturedAt,
            geometryType: 'none',
            confidence: 'high',
            tier: 1,
            assertions: [
              `${clause.instrument} ${clause.sectionNumber} (${clause.title}): ${clause.excerpt}`,
            ],
          });
        }
      }

      if (hybridWorkspace.length > 0) {
        summaryLines.push('Tenant workspace records:');
        for (const hit of hybridWorkspace) {
          const sourceType = hit.sourceType || 'workspace';
          const sourceId = hit.sourceId || hit.id;
          const distSuffix = hit.distanceMeters != null ? ` (${hit.distanceMeters}m away)` : '';
          summaryLines.push(
            `- [${sourceType}:${sourceId}] ${hit.title}${distSuffix}: ${hit.excerpt.slice(0, 220)}`
          );
          evidence.push({
            id: `${ctx.traceId}:workspace:${sourceType}:${sourceId}`,
            source: `workspace:${sourceType}`,
            sourceUrl: `capewise://workspace/${sourceType}/${sourceId}`,
            toolName: 'bylaw_rag_search',
            capturedAt,
            geometryType: hit.center ? 'point' : 'none',
            confidence: 'medium',
            tier: 1,
            assertions: [`[${sourceType}:${sourceId}] ${hit.title}${distSuffix}`],
          });
        }
      } else if (lexicalWorkspace.length > 0) {
        summaryLines.push(`Matched ${lexicalWorkspace.length} workspace record(s):`);
        for (const rec of lexicalWorkspace) {
          const hasPoint = typeof rec.lat === 'number' && typeof rec.lng === 'number';
          summaryLines.push(
            `- [${rec.recordType}] Erf ${rec.propertyId} — ${rec.title}: ${rec.excerpt.slice(0, 220)}`
          );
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
      }

      if (summaryLines.length === 0) {
        summaryLines.push(`No matching statutory clauses or tenant workspace records found for "${query}".`);
      }

      const bylawCount = hybridBylaws.length || lexicalClauses.length;
      const workspaceCount = hybridWorkspace.length || lexicalWorkspace.length;

      return {
        content: [
          { type: 'text', text: summaryLines.join('\n') },
          { type: 'json', data: searchResult },
        ],
        evidence,
        annotations: {
          backend: searchResult.backend ?? 'hybrid-rag',
          latencyMs: searchResult.latencyMs ?? 0,
          bylawCount,
          clauseCount: bylawCount,
          workspaceCount,
          workspaceRecordCount: workspaceCount,
        },
      };
    },
  };
}
