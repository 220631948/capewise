/**
 * ============================================================
 * FILE: src/server/rag/lexicalRagService.ts
 * PURPOSE:
 *   Server-side zero-extension lexical and spatial RAG retrieval service
 *   for CapeWise. Ranks City of Cape Town DMS 2015, MPBL 2015, and
 *   SPLUMA 2013 statutory clauses alongside tenant-scoped workspace
 *   records (`property_notes`, `field_observations`, `field_inspections`).
 *
 * RESPONSIBILITIES:
 *   - Query `rag.bylaw_clauses` via PostgreSQL `ts_rank_cd` + `pg_trgm`
 *     similarity + exact zoning tag and section filters when SQL is active
 *   - Degrade cleanly to deterministic in-memory lexical + trigram scoring
 *     over `BYLAW_CLAUSES_CORPUS` when `SQL_HOST` is unset or SQL is empty
 *   - Query tenant-scoped workspace records via `searchWorkspaceRecords()`
 *     with optional PostGIS `ST_DWithin` / Haversine radius filtering
 *   - Enforce EPSG:4326 `[lng, lat]` bounds and reject Null Island `[0, 0]`
 *   - Run both `scrubObject()` and `scrubParcelData()` on all retrieved
 *     workspace records before any excerpt enters an LLM prompt
 *
 * ARCHITECTURE ROLE:
 *   Shared server retrieval engine consumed by:
 *     1. `POST /api/gemini` (`src/server/routes/geminiRoutes.ts`)
 *     2. `POST /api/agent/run` (`server.ts`)
 *     3. `POST /api/agent/stream` (`src/server/routes/agentStreamRoutes.ts`)
 *
 * DEPENDENCIES:
 *   - drizzle-orm (`sql`)
 *   - ../../db/index.ts (`db`)
 *   - ../../db/operations.ts (`isSqlActive`, `searchWorkspaceRecords`, `RequesterScope`)
 *   - ../../data/bylawClausesCorpus.ts (`BYLAW_CLAUSES_CORPUS`)
 *   - ../middleware/llmPayloadScrubber.ts (`scrubObject`)
 *   - ../../services/geminiService.ts (`scrubParcelData`)
 *
 * DATA FLOW:
 *   Input: LexicalRagQuery + verified RequesterScope + optional Firestore DB
 *   Output: LexicalRagResponse { clauses, workspaceRecords, groundingText, backend, latencyMs }
 *
 * CHANGE NOTES:
 *   - Created for zero-extension PostgreSQL lexical RAG for bylaws and notes.
 *
 * AI AGENT NOTES:
 *   - Never bypass `scrubObject` / `scrubParcelData` on workspace records.
 *   - Never weaken tenant isolation or `RequesterScope` enforcement.
 *   - Keep numeric DMS 2015 bulk calculations delegated to `DMS_2015_RULES_MATRIX`.
 * ============================================================
 */

import { sql, type SQL } from 'drizzle-orm';
import { db as sqlDb } from '../../db/index.ts';
import {
  isSqlActive,
  searchWorkspaceRecords,
  type RequesterScope,
  type WorkspaceRecordHit,
  type WorkspaceRecordType,
  type WorkspaceSearchParams,
} from '../../db/operations.ts';
import {
  BYLAW_CLAUSES_CORPUS,
  type BylawClauseRecord,
  type ClauseVerificationStatus,
  type StatutoryInstrument,
} from '../../data/bylawClausesCorpus.ts';
import { scrubObject } from '../middleware/llmPayloadScrubber.ts';
import { geminiService } from '../../services/geminiService.ts';

export interface LexicalRagQuery {
  query: string;
  zoningCodes?: string[];
  sectionRef?: string;
  erfNumber?: string;
  suburb?: string;
  center?: [number, number]; // EPSG:4326 [lng, lat]
  radiusMeters?: number;
  includeBylaws?: boolean;
  includeWorkspaceNotes?: boolean;
  limit?: number;
}

export interface RankedBylawClause {
  clauseCode: string;
  instrument: StatutoryInstrument;
  sectionNumber: string;
  title: string;
  zoningTags: string[];
  excerpt: string;
  sourceUrl: string;
  effectiveDate: string;
  amendmentSource: string;
  verificationStatus: ClauseVerificationStatus;
  score: number;
}

export interface ScrubbedWorkspaceHit {
  id: string;
  recordType: WorkspaceRecordType;
  propertyId: string;
  title: string;
  excerpt: string;
  riskRating?: string | null;
  observedLandUse?: string | null;
  buildingCondition?: string | null;
  lat?: number | null;
  lng?: number | null;
  distanceMeters?: number | null;
  score: number;
  createdAt?: string | null;
}

export interface LexicalRagResponse {
  clauses: RankedBylawClause[];
  workspaceRecords: ScrubbedWorkspaceHit[];
  groundingText: string;
  backend: 'postgres' | 'firestore-fallback';
  latencyMs: number;
}

export type SqlQueryExecutor = (query: SQL) => Promise<{ rows?: unknown[] }>;

export interface LexicalRagDeps {
  firestoreDb?: any;
  checkSqlActive?: () => Promise<boolean>;
  queryClausesFromSql?: (input: LexicalRagQuery) => Promise<RankedBylawClause[] | null>;
  executeSql?: SqlQueryExecutor;
  hasPgTrgm?: () => Promise<boolean>;
  searchWorkspace?: (
    params: WorkspaceSearchParams,
    firestoreDb: any,
    scope: RequesterScope
  ) => Promise<{ records: WorkspaceRecordHit[]; backend: 'postgres' | 'firestore-fallback' }>;
  corpus?: readonly BylawClauseRecord[];
}

export const KNOWN_ZONING_RE =
  /\b(SR1|SR2|GR1|GR2|GR3|GR4|GR5|GR6|LB1|LB2|GB1|GB2|GB3|GB4|GB5|GB6|GB7|MU1|MU2|MU3|CO1|CO2|GI1|GI2|TR1|TR2|OS1|OS2|AG)\b/gi;

const SECTION_REF_RE = /\b(section|sec\.?|s\.?|item)\s*(\d+(?:\([a-z0-9]+\))?(?:-\d+)?)\b/gi;

const STATUTORY_STOP_TOKENS = new Set(['item', 'items', 'section', 'sections', 'clause', 'clauses']);

const EXTRA_WORKSPACE_PII_KEYS = [
  'userEmail',
  'email',
  'clientName',
  'clientContact',
  'phone',
  'phoneNumber',
  'mobile',
  'idNumber',
  'owner',
  'ownerName',
  'ownerType',
  'ownershipCategory',
  'owner_id',
  'owner_email',
  'titleDeedNumber',
  'bondAmount',
  'marketValue',
  'purchasePrice',
] as const;

export function validateOptionalCenter(center?: [number, number]): [number, number] | undefined {
  if (!center) return undefined;
  if (!Array.isArray(center) || center.length !== 2) {
    throw new Error('Invalid center coordinates: expected [longitude, latitude] in EPSG:4326.');
  }
  const [lng, lat] = center;
  if (!Number.isFinite(lng) || !Number.isFinite(lat) || lng < -180 || lng > 180 || lat < -90 || lat > 90) {
    throw new Error('Invalid center coordinates: out of EPSG:4326 bounds.');
  }
  if (Math.abs(lng) < 0.001 && Math.abs(lat) < 0.001) {
    throw new Error('SpatialThresholdFailure: Null-Island [0, 0] coordinates rejected.');
  }
  return [lng, lat];
}

function normalizeZoningCodes(codes?: string[], queryText?: string): string[] {
  const out = new Set<string>();
  for (const code of codes ?? []) {
    const clean = String(code || '').trim().toUpperCase();
    if (clean) out.add(clean);
  }
  if (queryText) {
    for (const match of queryText.matchAll(KNOWN_ZONING_RE)) {
      out.add(match[1].toUpperCase());
    }
  }
  return Array.from(out);
}

function extractSectionTokens(sectionRef?: string, queryText?: string): string[] {
  const out = new Set<string>();
  const combined = `${sectionRef ?? ''} ${queryText ?? ''}`;
  for (const match of combined.matchAll(SECTION_REF_RE)) {
    const rawPrefix = match[1].toLowerCase();
    const prefix = rawPrefix.startsWith('item') ? 'item' : 'section';
    out.add(`${prefix} ${match[2].toLowerCase()}`);
  }
  return Array.from(out);
}

function tokenize(text: string): string[] {
  return (text || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, ' ')
    .split(/\s+/)
    .filter((token) => token.length >= 2 && !STATUTORY_STOP_TOKENS.has(token));
}

function normalizeVerificationStatus(value: unknown): ClauseVerificationStatus {
  if (value === 'verified' || value === 'unverified' || value === 'superseded') {
    return value;
  }
  return 'unverified';
}

function buildTrigrams(text: string): Set<string> {
  const norm = `  ${(text || '').toLowerCase().replace(/\s+/g, ' ').trim()} `;
  const set = new Set<string>();
  for (let i = 0; i <= norm.length - 3; i += 1) {
    set.add(norm.slice(i, i + 3));
  }
  return set;
}

function trigramJaccard(a: string, b: string): number {
  const ga = buildTrigrams(a);
  const gb = buildTrigrams(b);
  if (ga.size === 0 || gb.size === 0) return 0;
  let inter = 0;
  for (const g of ga) {
    if (gb.has(g)) inter += 1;
  }
  const union = ga.size + gb.size - inter;
  return union > 0 ? inter / union : 0;
}

/**
 * Deterministic in-memory lexical + trigram ranking over the statutory corpus.
 * Used when PostgreSQL is inactive (`SQL_HOST` unset) or `rag.bylaw_clauses`
 * has not yet been seeded.
 */
export function rankClausesInMemory(
  input: LexicalRagQuery,
  corpus: readonly BylawClauseRecord[] = BYLAW_CLAUSES_CORPUS
): RankedBylawClause[] {
  const safeLimit = Math.min(Math.max(1, Math.floor(input.limit ?? 6)), 20);
  const queryText = (input.query || '').trim();
  const queryTokens = tokenize(queryText);
  const zoningCodes = normalizeZoningCodes(input.zoningCodes, queryText);
  const sectionTokens = extractSectionTokens(input.sectionRef, queryText);
  const normSectionRef = (input.sectionRef || '').trim().toLowerCase();

  const scored: RankedBylawClause[] = [];

  for (const clause of corpus) {
    const titleLower = clause.title.toLowerCase();
    const sectionLower = clause.sectionNumber.toLowerCase();
    const excerptLower = clause.excerpt.toLowerCase();
    const keywordBag = clause.keywords.map((k) => k.toLowerCase());
    const fullText = `${clause.instrument} ${clause.sectionNumber} ${clause.title} ${clause.keywords.join(' ')} ${clause.excerpt}`.toLowerCase();

    // Weighted lexical term frequency (approximates PostgreSQL setweight A/B/C ts_rank_cd)
    let lexicalScore = 0;
    for (const token of queryTokens) {
      if (sectionLower.includes(token) || titleLower.includes(token)) {
        lexicalScore += 1.0;
      } else if (keywordBag.some((k) => k.includes(token))) {
        lexicalScore += 0.6;
      } else if (excerptLower.includes(token)) {
        lexicalScore += 0.3;
      }
    }
    const normalizedLexical = queryTokens.length > 0 ? lexicalScore / queryTokens.length : 0;

    // Trigram similarity (approximates pg_trgm similarity on title + section)
    const trgm =
      queryText.length >= 3
        ? Math.max(
            trigramJaccard(queryText, `${clause.sectionNumber} ${clause.title}`),
            trigramJaccard(queryText, fullText.slice(0, 320))
          )
        : 0;

    // Exact zoning tag match boost
    let zoningBoost = 0;
    if (zoningCodes.length > 0) {
      const matchedZones = zoningCodes.filter((z) => clause.zoningTags.includes(z));
      if (matchedZones.length > 0) {
        // Prefer zone-specific clauses over universal clauses when a specific zone is requested
        const specificity = clause.zoningTags.length <= 7 ? 0.9 : 0.35;
        zoningBoost = specificity * (matchedZones.length / zoningCodes.length);
      }
    }

    // Exact section reference boost (e.g. "Section 99", "Section 42", "Item 21", "Item 50")
    let sectionBoost = 0;
    if (normSectionRef && sectionLower.includes(normSectionRef)) {
      sectionBoost = 1.2;
    } else if (sectionTokens.length > 0) {
      for (const sec of sectionTokens) {
        const baseSec = sec.replace(/\(.+\)$/, '');
        if (sectionLower.includes(sec)) {
          sectionBoost = Math.max(sectionBoost, 1.1);
        } else if (baseSec && sectionLower.includes(baseSec)) {
          sectionBoost = Math.max(sectionBoost, 0.85);
        } else if (keywordBag.some((k) => k === sec || k === baseSec)) {
          sectionBoost = Math.max(sectionBoost, 1.0);
        }
      }
    }

    const totalScore = Number((normalizedLexical + trgm * 0.5 + zoningBoost + sectionBoost).toFixed(4));
    if (totalScore > 0.08) {
      scored.push({
        clauseCode: clause.clauseCode,
        instrument: clause.instrument,
        sectionNumber: clause.sectionNumber,
        title: clause.title,
        zoningTags: [...clause.zoningTags],
        excerpt: clause.excerpt,
        sourceUrl: clause.sourceUrl,
        effectiveDate: clause.effectiveDate,
        amendmentSource: clause.amendmentSource,
        verificationStatus: clause.verificationStatus,
        score: totalScore,
      });
    }
  }

  return scored
    .sort((a, b) => b.score - a.score || a.clauseCode.localeCompare(b.clauseCode))
    .slice(0, safeLimit);
}

let cachedPgTrgmInstalled: boolean | null = null;

export function resetPgTrgmCacheForTests(): void {
  cachedPgTrgmInstalled = null;
}

/**
 * Checks whether PostgreSQL's `pg_trgm` extension is already installed.
 * Never attempts `CREATE EXTENSION` and requires zero superuser privileges.
 */
export async function detectPgTrgmInstalled(
  executeSql: SqlQueryExecutor = (q) => sqlDb.execute(q) as Promise<{ rows?: unknown[] }>
): Promise<boolean> {
  if (cachedPgTrgmInstalled !== null) {
    return cachedPgTrgmInstalled;
  }
  try {
    const res = await executeSql(
      sql`SELECT EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_trgm') AS installed`
    );
    const firstRow = (res.rows ?? [])[0] as Record<string, unknown> | undefined;
    const installed = Boolean(firstRow?.installed);
    cachedPgTrgmInstalled = installed;
    return installed;
  } catch {
    return false;
  }
}

function mapPgClauseRow(row: Record<string, unknown>): RankedBylawClause {
  return {
    clauseCode: String(row.clauseCode ?? ''),
    instrument: String(row.instrument ?? 'DMS 2015') as StatutoryInstrument,
    sectionNumber: String(row.sectionNumber ?? ''),
    title: String(row.title ?? ''),
    zoningTags: Array.isArray(row.zoningTags) ? row.zoningTags.map(String) : [],
    excerpt: String(row.excerpt ?? ''),
    sourceUrl: String(row.sourceUrl ?? ''),
    effectiveDate: String(row.effectiveDate ?? ''),
    amendmentSource: String(row.amendmentSource ?? ''),
    verificationStatus: normalizeVerificationStatus(row.verificationStatus),
    score: Number(row.score ?? 0),
  };
}

export async function queryClausesFromPostgres(
  input: LexicalRagQuery,
  deps: {
    executeSql?: SqlQueryExecutor;
    hasPgTrgm?: () => Promise<boolean>;
  } = {}
): Promise<RankedBylawClause[] | null> {
  const safeLimit = Math.min(Math.max(1, Math.floor(input.limit ?? 6)), 20);
  const queryText = (input.query || '').trim().slice(0, 500);
  const zoningCodes = normalizeZoningCodes(input.zoningCodes, queryText);
  const sectionRef = (input.sectionRef || '').trim().slice(0, 80);
  const execute = deps.executeSql ?? ((q: SQL) => sqlDb.execute(q) as Promise<{ rows?: unknown[] }>);

  try {
    const zoningArraySql =
      zoningCodes.length > 0
        ? sql`ARRAY[${sql.join(zoningCodes.map((z) => sql`${z}`), sql`, `)}]::text[]`
        : sql`ARRAY[]::text[]`;

    const result = await execute(sql`
      SELECT
        bc.clause_key AS "clauseCode",
        bc.instrument AS instrument,
        bc.section_number AS "sectionNumber",
        bc.title AS title,
        bc.zoning_tags AS "zoningTags",
        bc.excerpt AS excerpt,
        bc.source_url AS "sourceUrl",
        to_char(bc.effective_date, 'YYYY-MM-DD') AS "effectiveDate",
        bc.amendment_source AS "amendmentSource",
        bc.verification_status AS "verificationStatus",
        (
          CASE
            WHEN ${queryText} <> '' THEN
              coalesce(ts_rank_cd(bc.search_tsv, websearch_to_tsquery('english', ${queryText})), 0)
            ELSE 0
          END
          + CASE
              WHEN ${zoningCodes.length > 0} AND bc.zoning_tags && ${zoningArraySql} THEN
                CASE WHEN array_length(bc.zoning_tags, 1) <= 7 THEN 0.9 ELSE 0.35 END
              ELSE 0
            END
          + CASE
              WHEN ${sectionRef} <> '' AND lower(bc.section_number) LIKE '%' || lower(${sectionRef}) || '%' THEN 1.2
              ELSE 0
            END
        )::double precision AS score
      FROM rag.bylaw_clauses bc
      WHERE
        (${queryText} <> '' AND bc.search_tsv @@ websearch_to_tsquery('english', ${queryText}))
        OR (${zoningCodes.length > 0} AND bc.zoning_tags && ${zoningArraySql})
        OR (${sectionRef} <> '' AND lower(bc.section_number) LIKE '%' || lower(${sectionRef}) || '%')
      ORDER BY score DESC, bc.clause_key ASC
      LIMIT ${safeLimit}
    `);

    const primaryClauses = ((result.rows ?? []) as Array<Record<string, unknown>>).map(mapPgClauseRow);
    const mergedByCode = new Map<string, RankedBylawClause>();
    for (const clause of primaryClauses) {
      mergedByCode.set(clause.clauseCode, clause);
    }

    // Trigram similarity fallback when FTS returns fewer than `safeLimit` clauses
    // (handles misspellings and partial section queries) — strictly gated on pg_trgm availability.
    if (mergedByCode.size < safeLimit && (queryText.length >= 3 || sectionRef.length >= 2)) {
      const trgmInstalled = deps.hasPgTrgm
        ? await deps.hasPgTrgm()
        : await detectPgTrgmInstalled(execute);

      if (trgmInstalled) {
        const trgmQuery = queryText || sectionRef;
        const trgmResult = await execute(sql`
          SELECT
            bc.clause_key AS "clauseCode",
            bc.instrument AS instrument,
            bc.section_number AS "sectionNumber",
            bc.title AS title,
            bc.zoning_tags AS "zoningTags",
            bc.excerpt AS excerpt,
            bc.source_url AS "sourceUrl",
            to_char(bc.effective_date, 'YYYY-MM-DD') AS "effectiveDate",
            bc.amendment_source AS "amendmentSource",
            bc.verification_status AS "verificationStatus",
            (
              greatest(
                similarity(bc.title, ${trgmQuery}),
                similarity(bc.section_number, ${trgmQuery}),
                word_similarity(${trgmQuery}, bc.title),
                word_similarity(${trgmQuery}, bc.section_number)
              ) * 0.5
              + CASE
                  WHEN ${zoningCodes.length > 0} AND bc.zoning_tags && ${zoningArraySql} THEN
                    CASE WHEN array_length(bc.zoning_tags, 1) <= 7 THEN 0.9 ELSE 0.35 END
                  ELSE 0
                END
              + CASE
                  WHEN ${sectionRef} <> '' AND (
                    bc.section_number % ${sectionRef}
                    OR lower(bc.section_number) LIKE '%' || lower(${sectionRef}) || '%'
                  ) THEN 1.0
                  ELSE 0
                END
            )::double precision AS score
          FROM rag.bylaw_clauses bc
          WHERE
            bc.title % ${trgmQuery}
            OR bc.section_number % ${trgmQuery}
            OR ${trgmQuery} <% bc.title
            OR ${trgmQuery} <% bc.section_number
            OR (${sectionRef} <> '' AND bc.section_number % ${sectionRef})
          ORDER BY score DESC, bc.clause_key ASC
          LIMIT ${safeLimit}
        `);

        for (const row of (trgmResult.rows ?? []) as Array<Record<string, unknown>>) {
          const candidate = mapPgClauseRow(row);
          const existing = mergedByCode.get(candidate.clauseCode);
          if (!existing || candidate.score > existing.score) {
            mergedByCode.set(candidate.clauseCode, candidate);
          }
        }
      }
    }

    if (mergedByCode.size > 0) {
      return Array.from(mergedByCode.values())
        .sort((a, b) => b.score - a.score || a.clauseCode.localeCompare(b.clauseCode))
        .slice(0, safeLimit);
    }

    // Check whether rag.bylaw_clauses is seeded. If seeded, return [] (no silent fallback);
    // if unseeded (0 rows), return null so callers degrade to the in-memory corpus.
    const seededCheck = await execute(sql`SELECT 1 AS has_rows FROM rag.bylaw_clauses LIMIT 1`);
    const hasSeededRows = ((seededCheck.rows ?? []) as unknown[]).length > 0;
    if (hasSeededRows) {
      return [];
    }

    console.warn('[RAG-SQL-WARN] rag.bylaw_clauses is empty; run `npm run seed:rag` to seed PostgreSQL.');
    return null;
  } catch (err) {
    console.warn('[RAG-SQL-WARN] Falling back to in-memory bylaw corpus:', err instanceof Error ? err.message : err);
    return null;
  }
}

/**
 * Applies both `scrubObject` (server-side denylist) and `scrubParcelData`
 * (client/shared parcel scrubber) plus strips user/client contact PII before
 * any workspace record can enter an LLM prompt or agent evidence output.
 */
export function scrubWorkspaceRecordForLlm(record: WorkspaceRecordHit): ScrubbedWorkspaceHit {
  const cloned: Record<string, unknown> = { ...record };
  scrubObject(cloned);
  const parcelScrubbed = geminiService.scrubParcelData(cloned as Record<string, unknown>) as Record<string, unknown>;
  for (const key of EXTRA_WORKSPACE_PII_KEYS) {
    delete parcelScrubbed[key];
  }

  return {
    id: String(parcelScrubbed.id ?? ''),
    recordType: record.recordType,
    propertyId: String(parcelScrubbed.propertyId ?? ''),
    title: String(parcelScrubbed.title ?? '').slice(0, 200),
    excerpt: String(parcelScrubbed.excerpt ?? '').slice(0, 600),
    riskRating: parcelScrubbed.riskRating ? String(parcelScrubbed.riskRating) : null,
    observedLandUse: parcelScrubbed.observedLandUse ? String(parcelScrubbed.observedLandUse) : null,
    buildingCondition: parcelScrubbed.buildingCondition ? String(parcelScrubbed.buildingCondition) : null,
    lat: typeof parcelScrubbed.lat === 'number' ? parcelScrubbed.lat : null,
    lng: typeof parcelScrubbed.lng === 'number' ? parcelScrubbed.lng : null,
    distanceMeters: typeof parcelScrubbed.distanceMeters === 'number' ? parcelScrubbed.distanceMeters : null,
    score: Number(parcelScrubbed.score ?? 0),
    createdAt: parcelScrubbed.createdAt ? String(parcelScrubbed.createdAt) : null,
  };
}

/**
 * Formats verified statutory clauses and scrubbed workspace records into a
 * compact, clearly-delimited grounding block for Gemini prompts.
 */
export function formatGroundingExcerpts(
  clauses: RankedBylawClause[],
  workspaceRecords: ScrubbedWorkspaceHit[]
): string {
  const sections: string[] = [];

  const formatClauseLine = (c: RankedBylawClause): string => {
    const metaParts: string[] = [c.clauseCode];
    if (c.effectiveDate) metaParts.push(`effective ${c.effectiveDate}`);
    if (c.amendmentSource) metaParts.push(c.amendmentSource);
    if (c.verificationStatus !== 'verified') metaParts.push(`status: ${c.verificationStatus}`);
    return `- [${c.instrument} ${c.sectionNumber} | ${metaParts.join(' | ')}] ${c.title}: ${c.excerpt}`;
  };

  if (clauses.length > 0) {
    const verifiedClauses = clauses.filter((c) => c.verificationStatus === 'verified');
    const otherClauses = clauses.filter((c) => c.verificationStatus !== 'verified');

    if (verifiedClauses.length > 0) {
      sections.push(
        `VERIFIED STATUTORY CLAUSE EXCERPTS (cite exact section numbers):\n${verifiedClauses.map(formatClauseLine).join('\n')}`
      );
    }

    if (otherClauses.length > 0) {
      sections.push(
        `STATUTORY CLAUSE EXCERPTS (confirm against latest CoCT gazette before relying on status):\n${otherClauses.map(formatClauseLine).join('\n')}`
      );
    }
  }

  if (workspaceRecords.length > 0) {
    const noteLines = workspaceRecords.map((r) => {
      const dist =
        typeof r.distanceMeters === 'number' ? ` (${Math.round(r.distanceMeters)}m away)` : '';
      return `- [${r.recordType} | Erf ${r.propertyId}${dist}] ${r.title}: ${r.excerpt}`;
    });
    sections.push(`TENANT WORKSPACE NOTES & OBSERVATIONS (PII-scrubbed):\n${noteLines.join('\n')}`);
  }

  return sections.join('\n\n');
}

/**
 * Main retrieval entry point combining statutory bylaw lookup and
 * tenant-scoped workspace search with PII scrubbing.
 */
export async function retrieveBylawsAndNotes(
  input: LexicalRagQuery,
  scope: RequesterScope,
  deps: LexicalRagDeps = {}
): Promise<LexicalRagResponse> {
  const startedAt = Date.now();
  const validCenter = validateOptionalCenter(input.center);
  const includeBylaws = input.includeBylaws !== false;
  const includeWorkspaceNotes = input.includeWorkspaceNotes !== false;
  const limit = Math.min(Math.max(1, Math.floor(input.limit ?? 6)), 20);

  const sqlActiveFn = deps.checkSqlActive ?? isSqlActive;
  const sqlReady = await sqlActiveFn();
  let backend: 'postgres' | 'firestore-fallback' = sqlReady ? 'postgres' : 'firestore-fallback';

  const queryClausesFn =
    deps.queryClausesFromSql ??
    ((q: LexicalRagQuery) =>
      queryClausesFromPostgres(q, {
        executeSql: deps.executeSql,
        hasPgTrgm: deps.hasPgTrgm,
      }));
  const clausesPromise: Promise<RankedBylawClause[]> = includeBylaws
    ? sqlReady
      ? queryClausesFn({ ...input, limit }).then((pgClauses) =>
          pgClauses !== null
            ? pgClauses
            : rankClausesInMemory({ ...input, limit }, deps.corpus)
        )
      : Promise.resolve(rankClausesInMemory({ ...input, limit }, deps.corpus))
    : Promise.resolve([]);

  const wsSearchFn = deps.searchWorkspace ?? searchWorkspaceRecords;
  const workspacePromise: Promise<{
    records: WorkspaceRecordHit[];
    backend: 'postgres' | 'firestore-fallback';
  } | null> = includeWorkspaceNotes
    ? wsSearchFn(
        {
          query: input.query,
          propertyId: input.erfNumber,
          center: validCenter,
          radiusMeters: input.radiusMeters,
          limit,
          sqlActive: sqlReady,
        },
        deps.firestoreDb,
        scope
      )
    : Promise.resolve(null);

  const [clauses, wsResult] = await Promise.all([clausesPromise, workspacePromise]);

  let workspaceRecords: ScrubbedWorkspaceHit[] = [];
  if (wsResult) {
    backend = wsResult.backend;
    workspaceRecords = wsResult.records.map(scrubWorkspaceRecordForLlm);
  }

  const groundingText = formatGroundingExcerpts(clauses, workspaceRecords);
  const latencyMs = Date.now() - startedAt;

  return {
    clauses,
    workspaceRecords,
    groundingText,
    backend,
    latencyMs,
  };
}

/**
 * Idempotently seeds `BYLAW_CLAUSES_CORPUS` into PostgreSQL `rag.bylaw_clauses`
 * when SQL is active. Safe to invoke on startup or via maintenance script.
 */
export async function seedBylawClausesToSql(
  corpus: readonly BylawClauseRecord[] = BYLAW_CLAUSES_CORPUS,
  deps: {
    checkSqlActive?: () => Promise<boolean>;
    executeSql?: (query: SQL) => Promise<unknown>;
  } = {}
): Promise<{ seeded: number; skipped: boolean }> {
  const checkActive = deps.checkSqlActive ?? isSqlActive;
  if (!(await checkActive())) {
    return { seeded: 0, skipped: true };
  }

  const execute = deps.executeSql ?? ((q: SQL) => sqlDb.execute(q));

  let seeded = 0;
  for (const clause of corpus) {
    const zoningArraySql =
      clause.zoningTags.length > 0
        ? sql`ARRAY[${sql.join(clause.zoningTags.map((z) => sql`${z}`), sql`, `)}]::text[]`
        : sql`ARRAY[]::text[]`;
    const keywordsArraySql =
      clause.keywords.length > 0
        ? sql`ARRAY[${sql.join(clause.keywords.map((k) => sql`${k}`), sql`, `)}]::text[]`
        : sql`ARRAY[]::text[]`;

    await execute(sql`
      INSERT INTO rag.bylaw_clauses (
        clause_key, instrument, section_number, title,
        zoning_tags, keywords, excerpt, source_url,
        effective_date, amendment_source, verification_status
      ) VALUES (
        ${clause.clauseCode},
        ${clause.instrument},
        ${clause.sectionNumber},
        ${clause.title},
        ${zoningArraySql},
        ${keywordsArraySql},
        ${clause.excerpt},
        ${clause.sourceUrl},
        ${clause.effectiveDate}::date,
        ${clause.amendmentSource},
        ${clause.verificationStatus}
      )
      ON CONFLICT (clause_key) DO UPDATE SET
        instrument = EXCLUDED.instrument,
        section_number = EXCLUDED.section_number,
        title = EXCLUDED.title,
        zoning_tags = EXCLUDED.zoning_tags,
        keywords = EXCLUDED.keywords,
        excerpt = EXCLUDED.excerpt,
        source_url = EXCLUDED.source_url,
        effective_date = EXCLUDED.effective_date,
        amendment_source = EXCLUDED.amendment_source,
        verification_status = EXCLUDED.verification_status,
        updated_at = NOW()
    `);
    seeded += 1;
  }

  return { seeded, skipped: false };
}
