/**
 * ============================================================
 * FILE: src/server/rag/hybridRetrievalService.ts
 * PURPOSE:
 *   Hybrid Reciprocal Rank Fusion (RRF) retrieval service combining
 *   PostgreSQL `pgvector` HNSW cosine distance, PostgreSQL `tsvector`
 *   lexical ranking (`ts_rank_cd`), and optional PostGIS `ST_DWithin`
 *   or `property_id` filters across shared statutory bylaws and
 *   tenant-scoped workspace records.
 *
 * RESPONSIBILITIES:
 *   - Enforce strict `tenantId` + `RequesterScope` (`uid` or `isSuperAdmin`)
 *     isolation on every workspace retrieval path (SQL RLS + WHERE clause +
 *     `applyRequesterScope` defense-in-depth).
 *   - Combine vector similarity rank and full-text lexical rank via
 *     Reciprocal Rank Fusion (RRF, k = 60).
 *   - Provide deterministic in-memory RRF + Haversine spatial fallback when
 *     `SQL_HOST` is unconfigured or PostgreSQL is unreachable.
 *   - Format retrieved passages into scrubbed, structured citation blocks
 *     for Gemini prompt grounding.
 *
 * ARCHITECTURE ROLE:
 *   Shared retrieval kernel consumed by:
 *   1. `server.ts` / `agentStreamRoutes.ts` (`bylaw_rag_search` agent tool)
 *   2. `src/server/routes/geminiRoutes.ts` (`chat` and `insights` grounding)
 *
 * DEPENDENCIES:
 *   - drizzle-orm (sql)
 *   - ../../db/index.ts (db as sqlDb)
 *   - ../../db/operations.ts (applyRequesterScope, RequesterScope)
 *   - ../middleware/llmPayloadScrubber.ts (scrubObject)
 *   - ./embeddingService.ts (embedText, formatVectorLiteral, stores, coords)
 *
 * AI AGENT NOTES:
 *   - Deny-by-default: workspace queries without both a non-empty `tenantId`
 *     and a valid `RequesterScope` return zero workspace hits.
 *   - Every SQL query carries a bounded `LIMIT`.
 * ============================================================
 */

import { sql } from 'drizzle-orm';
import { db as sqlDb } from '../../db/index.ts';
import { applyRequesterScope, type RequesterScope } from '../../db/operations.ts';
import { scrubObject } from '../middleware/llmPayloadScrubber.ts';
import {
  embedText,
  formatVectorLiteral,
  getBylawMemoryStore,
  getWorkspaceMemoryStore,
  parseValidEpsg4326,
  type EmbedTextFn,
  type WorkspaceSourceType,
} from './embeddingService.ts';

export const RRF_K = 60;
const MAX_TOP_K = 20;
const DEFAULT_TOP_K = 6;
const CANDIDATE_LIMIT = 20;

export interface HybridRagSearchRequest {
  query: string;
  tenantId?: string;
  scope?: RequesterScope;
  propertyId?: string;
  zoningCodes?: string[];
  /** Optional EPSG:4326 [lng, lat] center for PostGIS ST_DWithin spatial filtering */
  center?: [number, number];
  /** Spatial search radius in metres (default 500m when center is provided) */
  radiusMeters?: number;
  /** Which corpora to search (defaults to both 'bylaws' and 'workspace') */
  includeBylaws?: boolean;
  includeWorkspace?: boolean;
  sourceTypes?: WorkspaceSourceType[];
  topK?: number;
}

export interface BylawCitationHit {
  kind: 'bylaw';
  id: string;
  statute: string;
  clauseRef: string;
  title: string;
  excerpt: string;
  zoningCodes: string[];
  sourceUrl: string;
  rrfScore: number;
  vectorRank: number | null;
  lexicalRank: number | null;
}

export interface WorkspaceCitationHit {
  kind: 'workspace';
  id: string;
  tenantId: string;
  userUid: string;
  sourceType: WorkspaceSourceType;
  sourceId: string;
  propertyId: string | null;
  title: string;
  excerpt: string;
  center: [number, number] | null;
  distanceMeters: number | null;
  rrfScore: number;
  vectorRank: number | null;
  lexicalRank: number | null;
}

export type HybridRagHit = BylawCitationHit | WorkspaceCitationHit;

export interface HybridRagSearchResult {
  query: string;
  bylaws: BylawCitationHit[];
  workspace: WorkspaceCitationHit[];
  hits: HybridRagHit[];
  backend: 'postgres-pgvector' | 'memory-fallback';
  latencyMs: number;
}

export interface HybridRetrievalDeps {
  embedFn?: EmbedTextFn;
  sqlExecutor?: {
    execute: (query: ReturnType<typeof sql>) => Promise<{ rows?: Array<Record<string, unknown>> } | Array<Record<string, unknown>>>;
  };
  isSqlActive?: () => boolean;
}

// ============================================================================
// Pure RRF & Scoring Math
// ============================================================================

export function computeRrfScore(
  vectorRank: number | null,
  lexicalRank: number | null,
  k: number = RRF_K
): number {
  let score = 0;
  if (vectorRank !== null && vectorRank > 0) {
    score += 1 / (k + vectorRank);
  }
  if (lexicalRank !== null && lexicalRank > 0) {
    score += 1 / (k + lexicalRank);
  }
  return score;
}

export function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length === 0 || a.length !== b.length) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i += 1) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom > 0 ? dot / denom : 0;
}

function haversineMeters(a: [number, number], b: [number, number]): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6_371_000;
  const dLat = toRad(b[1] - a[1]);
  const dLng = toRad(b[0] - a[0]);
  const lat1 = toRad(a[1]);
  const lat2 = toRad(b[1]);
  const sinDLat = Math.sin(dLat / 2);
  const sinDLng = Math.sin(dLng / 2);
  const h = sinDLat * sinDLat + Math.cos(lat1) * Math.cos(lat2) * sinDLng * sinDLng;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, ' ')
    .split(/\s+/)
    .filter((tok) => tok.length >= 2);
}

function computeLexicalScore(queryTokens: string[], documentText: string, zoningBoost: number = 0): number {
  if (queryTokens.length === 0) return zoningBoost;
  const docLower = documentText.toLowerCase();
  let matched = 0;
  let termHits = 0;
  for (const token of queryTokens) {
    if (docLower.includes(token)) {
      matched += 1;
      // Count up to 3 occurrences per term for diminishing TF
      let idx = -1;
      let count = 0;
      while ((idx = docLower.indexOf(token, idx + 1)) !== -1 && count < 3) {
        count += 1;
      }
      termHits += count;
    }
  }
  if (matched === 0 && zoningBoost === 0) return 0;
  const coverage = matched / queryTokens.length;
  return coverage * 2 + termHits * 0.25 + zoningBoost;
}

function extractRows(res: unknown): Array<Record<string, unknown>> {
  if (Array.isArray(res)) return res as Array<Record<string, unknown>>;
  if (res && typeof res === 'object' && Array.isArray((res as { rows?: unknown[] }).rows)) {
    return (res as { rows: Array<Record<string, unknown>> }).rows;
  }
  return [];
}

// ============================================================================
// PostgreSQL Hybrid Retrieval (pgvector HNSW + tsvector FTS + PostGIS ST_DWithin)
// ============================================================================

async function searchBylawsSql(
  query: string,
  queryVector: number[] | null,
  zoningCodes: string[],
  topK: number,
  executor: NonNullable<HybridRetrievalDeps['sqlExecutor']>
): Promise<BylawCitationHit[]> {
  const vecLiteral = queryVector ? formatVectorLiteral(queryVector) : null;
  const normalizedZones = zoningCodes.map((z) => z.trim().toUpperCase()).filter(Boolean);

  const res = vecLiteral
    ? await executor.execute(sql`
        WITH vector_candidates AS (
          SELECT
            id,
            ROW_NUMBER() OVER (ORDER BY embedding <=> ${vecLiteral}::vector ASC) AS v_rank
          FROM rag.bylaw_clauses
          WHERE embedding IS NOT NULL
          ORDER BY embedding <=> ${vecLiteral}::vector ASC
          LIMIT ${CANDIDATE_LIMIT}
        ),
        lexical_candidates AS (
          SELECT
            id,
            ROW_NUMBER() OVER (
              ORDER BY ts_rank_cd(content_tsv, plainto_tsquery('english', ${query})) DESC
            ) AS l_rank
          FROM rag.bylaw_clauses
          WHERE content_tsv @@ plainto_tsquery('english', ${query})
          ORDER BY ts_rank_cd(content_tsv, plainto_tsquery('english', ${query})) DESC
          LIMIT ${CANDIDATE_LIMIT}
        ),
        fused AS (
          SELECT
            COALESCE(v.id, l.id) AS id,
            v.v_rank,
            l.l_rank,
            (
              COALESCE(1.0 / (${RRF_K} + v.v_rank), 0.0) +
              COALESCE(1.0 / (${RRF_K} + l.l_rank), 0.0)
            ) AS rrf_score
          FROM vector_candidates v
          FULL OUTER JOIN lexical_candidates l ON v.id = l.id
        )
        SELECT
          b.id,
          b.statute,
          b.clause_ref,
          b.title,
          b.body,
          b.zoning_codes,
          b.source_url,
          f.v_rank,
          f.l_rank,
          f.rrf_score
        FROM fused f
        JOIN rag.bylaw_clauses b ON b.id = f.id
        ORDER BY f.rrf_score DESC
        LIMIT ${topK}
      `)
    : await executor.execute(sql`
        SELECT
          id,
          statute,
          clause_ref,
          title,
          body,
          zoning_codes,
          source_url,
          NULL::int AS v_rank,
          ROW_NUMBER() OVER (
            ORDER BY ts_rank_cd(content_tsv, plainto_tsquery('english', ${query})) DESC
          ) AS l_rank,
          (1.0 / (${RRF_K} + ROW_NUMBER() OVER (
            ORDER BY ts_rank_cd(content_tsv, plainto_tsquery('english', ${query})) DESC
          ))) AS rrf_score
        FROM rag.bylaw_clauses
        WHERE content_tsv @@ plainto_tsquery('english', ${query})
        ORDER BY ts_rank_cd(content_tsv, plainto_tsquery('english', ${query})) DESC
        LIMIT ${topK}
      `);

  const rows = extractRows(res);
  return rows.map((row) => {
    const rowZones = Array.isArray(row.zoning_codes) ? row.zoning_codes.map(String) : [];
    const zoneMatch = normalizedZones.length > 0 && rowZones.some((z) => normalizedZones.includes(z.toUpperCase()));
    const baseScore = Number(row.rrf_score ?? 0);
    return {
      kind: 'bylaw',
      id: String(row.id),
      statute: String(row.statute),
      clauseRef: String(row.clause_ref),
      title: String(row.title),
      excerpt: String(row.body ?? '').slice(0, 600),
      zoningCodes: rowZones,
      sourceUrl: String(row.source_url ?? ''),
      rrfScore: zoneMatch ? baseScore + 0.005 : baseScore,
      vectorRank: row.v_rank != null ? Number(row.v_rank) : null,
      lexicalRank: row.l_rank != null ? Number(row.l_rank) : null,
    };
  });
}

async function searchWorkspaceSql(
  query: string,
  queryVector: number[] | null,
  tenantId: string,
  scope: RequesterScope,
  propertyId: string | undefined,
  center: [number, number] | null,
  radiusMeters: number,
  topK: number,
  executor: NonNullable<HybridRetrievalDeps['sqlExecutor']>
): Promise<WorkspaceCitationHit[]> {
  // Enforce PostgreSQL RLS session setting
  await executor.execute(sql`SELECT set_config('app.tenant_id', ${tenantId}, true)`);

  const vecLiteral = queryVector ? formatVectorLiteral(queryVector) : null;
  const ownerFilter = scope.isSuperAdmin
    ? sql`TRUE`
    : sql`owner_uid = ${scope.uid}`;
  const propFilter = propertyId
    ? sql`property_id = ${propertyId}`
    : sql`TRUE`;
  const spatialFilter = center
    ? sql`(geom IS NOT NULL AND ST_DWithin(geom::geography, ST_SetSRID(ST_MakePoint(${center[0]}, ${center[1]}), 4326)::geography, ${radiusMeters}))`
    : sql`TRUE`;
  const distanceExpr = center
    ? sql`CASE WHEN geom IS NOT NULL THEN ST_Distance(geom::geography, ST_SetSRID(ST_MakePoint(${center[0]}, ${center[1]}), 4326)::geography) ELSE NULL END`
    : sql`NULL::double precision`;

  const res = vecLiteral
    ? await executor.execute(sql`
        WITH scoped AS (
          SELECT
            id, tenant_id, owner_uid, source_type, source_id, property_id,
            title, content, geom, content_tsv, embedding,
            ${distanceExpr} AS distance_m
          FROM rag.workspace_embeddings
          WHERE tenant_id = ${tenantId}
            AND ${ownerFilter}
            AND ${propFilter}
            AND ${spatialFilter}
        ),
        vector_candidates AS (
          SELECT
            id,
            ROW_NUMBER() OVER (ORDER BY embedding <=> ${vecLiteral}::vector ASC) AS v_rank
          FROM scoped
          WHERE embedding IS NOT NULL
          ORDER BY embedding <=> ${vecLiteral}::vector ASC
          LIMIT ${CANDIDATE_LIMIT}
        ),
        lexical_candidates AS (
          SELECT
            id,
            ROW_NUMBER() OVER (
              ORDER BY ts_rank_cd(content_tsv, plainto_tsquery('english', ${query})) DESC
            ) AS l_rank
          FROM scoped
          WHERE content_tsv @@ plainto_tsquery('english', ${query})
          ORDER BY ts_rank_cd(content_tsv, plainto_tsquery('english', ${query})) DESC
          LIMIT ${CANDIDATE_LIMIT}
        ),
        fused AS (
          SELECT
            COALESCE(v.id, l.id) AS id,
            v.v_rank,
            l.l_rank,
            (
              COALESCE(1.0 / (${RRF_K} + v.v_rank), 0.0) +
              COALESCE(1.0 / (${RRF_K} + l.l_rank), 0.0)
            ) AS rrf_score
          FROM vector_candidates v
          FULL OUTER JOIN lexical_candidates l ON v.id = l.id
        )
        SELECT
          s.id,
          s.tenant_id,
          s.owner_uid,
          s.source_type,
          s.source_id,
          s.property_id,
          s.title,
          s.content,
          ST_X(s.geom) AS lng,
          ST_Y(s.geom) AS lat,
          s.distance_m,
          f.v_rank,
          f.l_rank,
          f.rrf_score
        FROM fused f
        JOIN scoped s ON s.id = f.id
        ORDER BY f.rrf_score DESC
        LIMIT ${topK}
      `)
    : await executor.execute(sql`
        SELECT
          id,
          tenant_id,
          owner_uid,
          source_type,
          source_id,
          property_id,
          title,
          content,
          ST_X(geom) AS lng,
          ST_Y(geom) AS lat,
          ${distanceExpr} AS distance_m,
          NULL::int AS v_rank,
          ROW_NUMBER() OVER (
            ORDER BY ts_rank_cd(content_tsv, plainto_tsquery('english', ${query})) DESC
          ) AS l_rank,
          (1.0 / (${RRF_K} + ROW_NUMBER() OVER (
            ORDER BY ts_rank_cd(content_tsv, plainto_tsquery('english', ${query})) DESC
          ))) AS rrf_score
        FROM rag.workspace_embeddings
        WHERE tenant_id = ${tenantId}
          AND ${ownerFilter}
          AND ${propFilter}
          AND ${spatialFilter}
          AND (
            content_tsv @@ plainto_tsquery('english', ${query})
            OR ${propertyId ? sql`TRUE` : sql`FALSE`}
          )
        ORDER BY rrf_score DESC
        LIMIT ${topK}
      `);

  const rows = extractRows(res);
  const mapped: WorkspaceCitationHit[] = rows.map((row) => {
    const coords = parseValidEpsg4326(
      row.lng as number | null | undefined,
      row.lat as number | null | undefined
    );
    return {
      kind: 'workspace',
      id: String(row.id),
      tenantId: String(row.tenant_id),
      userUid: String(row.owner_uid),
      sourceType: String(row.source_type) as WorkspaceSourceType,
      sourceId: String(row.source_id),
      propertyId: row.property_id != null ? String(row.property_id) : null,
      title: String(row.title),
      excerpt: String(row.content ?? '').slice(0, 600),
      center: coords,
      distanceMeters: row.distance_m != null ? Math.round(Number(row.distance_m)) : null,
      rrfScore: Number(row.rrf_score ?? 0),
      vectorRank: row.v_rank != null ? Number(row.v_rank) : null,
      lexicalRank: row.l_rank != null ? Number(row.l_rank) : null,
    };
  });

  // Defense-in-depth: apply RequesterScope + tenantId filter on returned rows
  return applyRequesterScope(
    mapped.filter((r) => r.tenantId === tenantId),
    scope
  );
}

// ============================================================================
// In-Memory Deterministic RRF Fallback (when SQL_HOST is unset or unreachable)
// ============================================================================

function searchBylawsMemory(
  query: string,
  queryVector: number[] | null,
  zoningCodes: string[],
  topK: number
): BylawCitationHit[] {
  const store = Array.from(getBylawMemoryStore().values());
  const queryTokens = tokenize(query);
  const normalizedZones = new Set(zoningCodes.map((z) => z.trim().toUpperCase()).filter(Boolean));

  // Vector ranking
  const vectorRanked = queryVector
    ? store
        .filter((c) => Array.isArray(c.embedding) && c.embedding.length === queryVector.length)
        .map((c) => ({ id: c.id, sim: cosineSimilarity(queryVector, c.embedding!) }))
        .sort((a, b) => b.sim - a.sim)
        .slice(0, CANDIDATE_LIMIT)
    : [];
  const vectorRankMap = new Map<string, number>();
  vectorRanked.forEach((item, idx) => vectorRankMap.set(item.id, idx + 1));

  // Lexical ranking
  const lexicalRanked = store
    .map((c) => {
      const zoneOverlap = c.zoningCodes.some((z) => normalizedZones.has(z.toUpperCase()));
      const zoningBoost = zoneOverlap ? 0.8 : 0;
      const docText = `${c.id} ${c.clauseRef} ${c.title} ${c.body} ${c.zoningCodes.join(' ')}`;
      const score = computeLexicalScore(queryTokens, docText, zoningBoost);
      return { id: c.id, score };
    })
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, CANDIDATE_LIMIT);
  const lexicalRankMap = new Map<string, number>();
  lexicalRanked.forEach((item, idx) => lexicalRankMap.set(item.id, idx + 1));

  const candidateIds = new Set([...vectorRankMap.keys(), ...lexicalRankMap.keys()]);
  const hits: BylawCitationHit[] = [];

  for (const id of candidateIds) {
    const clause = getBylawMemoryStore().get(id);
    if (!clause) continue;
    const vRank = vectorRankMap.get(id) ?? null;
    const lRank = lexicalRankMap.get(id) ?? null;
    const zoneOverlap = clause.zoningCodes.some((z) => normalizedZones.has(z.toUpperCase()));
    const rrfScore = computeRrfScore(vRank, lRank) + (zoneOverlap ? 0.005 : 0);
    hits.push({
      kind: 'bylaw',
      id: clause.id,
      statute: clause.statute,
      clauseRef: clause.clauseRef,
      title: clause.title,
      excerpt: clause.body.slice(0, 600),
      zoningCodes: [...clause.zoningCodes],
      sourceUrl: clause.sourceUrl,
      rrfScore,
      vectorRank: vRank,
      lexicalRank: lRank,
    });
  }

  return hits.sort((a, b) => b.rrfScore - a.rrfScore).slice(0, topK);
}

function searchWorkspaceMemory(
  query: string,
  queryVector: number[] | null,
  tenantId: string,
  scope: RequesterScope,
  propertyId: string | undefined,
  center: [number, number] | null,
  radiusMeters: number,
  sourceTypes: WorkspaceSourceType[] | undefined,
  topK: number
): WorkspaceCitationHit[] {
  const allowedSourceTypes = sourceTypes && sourceTypes.length > 0 ? new Set(sourceTypes) : null;

  // Strict tenant + RequesterScope pre-filtering (deny-by-default)
  const rawScoped = Array.from(getWorkspaceMemoryStore().values())
    .filter((rec) => rec.tenantId === tenantId)
    .map((rec) => ({ ...rec, userUid: rec.ownerUid }));

  const ownerScoped = applyRequesterScope(rawScoped, scope);

  const filtered = ownerScoped
    .map((rec) => {
      if (allowedSourceTypes && !allowedSourceTypes.has(rec.sourceType)) return null;
      if (propertyId && rec.propertyId !== propertyId) return null;
      let distanceMeters: number | null = null;
      if (center) {
        if (!rec.center) return null;
        distanceMeters = Math.round(haversineMeters(center, rec.center));
        if (distanceMeters > radiusMeters) return null;
      }
      return { rec, distanceMeters };
    })
    .filter((item): item is { rec: (typeof ownerScoped)[number]; distanceMeters: number | null } => item !== null);

  if (filtered.length === 0) return [];

  const queryTokens = tokenize(query);

  const vectorRanked = queryVector
    ? filtered
        .filter(({ rec }) => Array.isArray(rec.embedding) && rec.embedding.length === queryVector.length)
        .map(({ rec }) => ({ id: rec.id, sim: cosineSimilarity(queryVector, rec.embedding!) }))
        .sort((a, b) => b.sim - a.sim)
        .slice(0, CANDIDATE_LIMIT)
    : [];
  const vectorRankMap = new Map<string, number>();
  vectorRanked.forEach((item, idx) => vectorRankMap.set(item.id, idx + 1));

  const lexicalRanked = filtered
    .map(({ rec }) => {
      const docText = `${rec.title} ${rec.content} ${rec.propertyId ?? ''} ${rec.sourceType}`;
      const baseLex = computeLexicalScore(queryTokens, docText, propertyId && rec.propertyId === propertyId ? 0.5 : 0);
      return { id: rec.id, score: baseLex };
    })
    .filter((item) => item.score > 0 || Boolean(propertyId))
    .sort((a, b) => b.score - a.score)
    .slice(0, CANDIDATE_LIMIT);
  const lexicalRankMap = new Map<string, number>();
  lexicalRanked.forEach((item, idx) => lexicalRankMap.set(item.id, idx + 1));

  const candidateIds = new Set([...vectorRankMap.keys(), ...lexicalRankMap.keys()]);
  const byId = new Map(filtered.map((item) => [item.rec.id, item]));
  const hits: WorkspaceCitationHit[] = [];

  for (const id of candidateIds) {
    const entry = byId.get(id);
    if (!entry) continue;
    const { rec, distanceMeters } = entry;
    const vRank = vectorRankMap.get(id) ?? null;
    const lRank = lexicalRankMap.get(id) ?? null;
    const rrfScore = computeRrfScore(vRank, lRank);
    hits.push({
      kind: 'workspace',
      id: rec.id,
      tenantId: rec.tenantId,
      userUid: rec.ownerUid,
      sourceType: rec.sourceType,
      sourceId: rec.sourceId,
      propertyId: rec.propertyId,
      title: rec.title,
      excerpt: rec.content.slice(0, 600),
      center: rec.center,
      distanceMeters,
      rrfScore,
      vectorRank: vRank,
      lexicalRank: lRank,
    });
  }

  return hits.sort((a, b) => b.rrfScore - a.rrfScore).slice(0, topK);
}

// ============================================================================
// Public Unified Hybrid Search Entry Point
// ============================================================================

export async function hybridSearch(
  request: HybridRagSearchRequest,
  deps?: HybridRetrievalDeps
): Promise<HybridRagSearchResult> {
  const startedAt = Date.now();
  const query = String(request.query || '').trim();
  const topK = Math.max(1, Math.min(MAX_TOP_K, request.topK ?? DEFAULT_TOP_K));
  const includeBylaws = request.includeBylaws !== false;
  const includeWorkspace = request.includeWorkspace !== false;
  const zoningCodes = request.zoningCodes ?? [];
  const validCenter = request.center
    ? parseValidEpsg4326(request.center[0], request.center[1])
    : null;
  const radiusMeters =
    typeof request.radiusMeters === 'number' &&
    Number.isFinite(request.radiusMeters) &&
    request.radiusMeters > 0
      ? Math.min(request.radiusMeters, 50_000)
      : 500;

  if (!query) {
    return {
      query: '',
      bylaws: [],
      workspace: [],
      hits: [],
      backend: 'memory-fallback',
      latencyMs: Date.now() - startedAt,
    };
  }

  // Generate query embedding (returns null gracefully when GEMINI_API_KEY is unset)
  const queryVector = await embedText(query, deps);

  // Deny-by-default check for workspace search
  const tenantId = typeof request.tenantId === 'string' ? request.tenantId.trim() : '';
  const scope = request.scope;
  const canQueryWorkspace =
    includeWorkspace &&
    tenantId.length > 0 &&
    Boolean(scope && (scope.isSuperAdmin || (typeof scope.uid === 'string' && scope.uid.trim().length > 0)));

  const sqlActive = deps?.isSqlActive ? deps.isSqlActive() : Boolean(process.env.SQL_HOST);
  const executor = deps?.sqlExecutor ?? (sqlDb as unknown as NonNullable<HybridRetrievalDeps['sqlExecutor']>);

  let bylaws: BylawCitationHit[] = [];
  let workspace: WorkspaceCitationHit[] = [];
  let backend: 'postgres-pgvector' | 'memory-fallback' = 'memory-fallback';

  if (sqlActive) {
    try {
      const [sqlBylaws, sqlWorkspace] = await Promise.all([
        includeBylaws
          ? searchBylawsSql(query, queryVector, zoningCodes, topK, executor)
          : Promise.resolve([]),
        canQueryWorkspace && scope
          ? searchWorkspaceSql(
              query,
              queryVector,
              tenantId,
              scope,
              request.propertyId,
              validCenter,
              radiusMeters,
              topK,
              executor
            )
          : Promise.resolve([]),
      ]);
      bylaws = sqlBylaws;
      workspace = sqlWorkspace;
      backend = 'postgres-pgvector';
    } catch (err) {
      console.warn(
        '[RAG-RETRIEVAL] PostgreSQL hybrid search failed; falling back to in-memory RRF:',
        err instanceof Error ? err.message : err
      );
      bylaws = includeBylaws
        ? searchBylawsMemory(query, queryVector, zoningCodes, topK)
        : [];
      workspace =
        canQueryWorkspace && scope
          ? searchWorkspaceMemory(
              query,
              queryVector,
              tenantId,
              scope,
              request.propertyId,
              validCenter,
              radiusMeters,
              request.sourceTypes,
              topK
            )
          : [];
      backend = 'memory-fallback';
    }
  } else {
    bylaws = includeBylaws
      ? searchBylawsMemory(query, queryVector, zoningCodes, topK)
      : [];
    workspace =
      canQueryWorkspace && scope
        ? searchWorkspaceMemory(
            query,
            queryVector,
            tenantId,
            scope,
            request.propertyId,
            validCenter,
            radiusMeters,
            request.sourceTypes,
            topK
          )
        : [];
  }

  // Merge and rank combined hits by RRF score
  const hits: HybridRagHit[] = [...bylaws, ...workspace]
    .sort((a, b) => b.rrfScore - a.rrfScore)
    .slice(0, topK * 2);

  return {
    query,
    bylaws,
    workspace,
    hits,
    backend,
    latencyMs: Date.now() - startedAt,
  };
}

/**
 * Format retrieved statutory clauses and tenant workspace records into a
 * scrubbed, structured prompt grounding block for Gemini generation.
 */
export function formatRagCitationsForPrompt(result: HybridRagSearchResult): string {
  const safeResult = scrubObject(structuredClone(result));
  const lines: string[] = [];

  if (safeResult.bylaws.length > 0) {
    lines.push('=== VERIFIED STATUTORY CLAUSES (CITE EXACT CLAUSE IDS) ===');
    for (const clause of safeResult.bylaws) {
      lines.push(`[${clause.id}] ${clause.clauseRef} — ${clause.title}`);
      lines.push(`Excerpt: ${clause.excerpt}`);
    }
  }

  if (safeResult.workspace.length > 0) {
    lines.push('=== TENANT WORKSPACE RECORDS (PARCEL NOTES & FIELD HISTORY) ===');
    for (const note of safeResult.workspace) {
      const loc = note.distanceMeters != null ? ` (${note.distanceMeters}m away)` : '';
      lines.push(
        `[WORKSPACE:${note.sourceType}:${note.sourceId}] ${note.title}${loc}${note.propertyId ? ` [Erf/Parcel: ${note.propertyId}]` : ''}`
      );
      lines.push(`Excerpt: ${note.excerpt}`);
    }
  }

  if (lines.length === 0) return '';

  lines.push(
    'GROUNDING RULES: Cite the exact statutory clause IDs above (e.g., [DMS-2015-ITEM-22], [MPBL-2015-S99-1], [SPLUMA-2013-S7]) when making statutory claims. Do not fabricate section numbers. Include an explicit advisory disclaimer stating that CapeWise is not a SACPLAN registered planner or municipal authority.'
  );

  return lines.join('\n');
}
