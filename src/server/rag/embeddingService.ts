/**
 * ============================================================
 * FILE: src/server/rag/embeddingService.ts
 * PURPOSE:
 *   Server-side embedding and indexing pipeline for CapeWise RAG.
 *   Generates 768-dimensional embeddings via `@google/genai` `embedContent`,
 *   enforces fail-closed PII scrubbing via `scrubObject` before any payload
 *   leaves the server, seeds statutory bylaw clauses into `rag.bylaw_clauses`,
 *   and asynchronously indexes tenant workspace records (`property_notes`,
 *   `field_observations`, `field_inspections`, `statutory_dossiers`) into
 *   `rag.workspace_embeddings`.
 *
 * RESPONSIBILITIES:
 *   - Scrub all workspace objects/payloads using `scrubObject` before
 *     text serialization or embedding generation.
 *   - Generate embeddings with `@google/genai` `ai.models.embedContent`
 *     (`gemini-embedding-001`, 768 dims) with graceful fallback when
 *     `GEMINI_API_KEY` is unconfigured.
 *   - Seed `STATUTORY_BYLAW_CORPUS` into PostgreSQL `rag.bylaw_clauses`
 *     and the deterministic in-memory fallback store.
 *   - Asynchronously index workspace writes with EPSG:4326 coordinate
 *     validation (rejecting Null Island [0,0]) and PostgreSQL RLS session
 *     scoping (`set_config('app.tenant_id', ..., true)`).
 *
 * ARCHITECTURE ROLE:
 *   Called on seed (`scripts/seed-rag-bylaws.ts`) and asynchronously from
 *   write hooks in `src/db/operations.ts`, `src/db/surveyOperations.ts`,
 *   and `src/server/routes/statutoryDossiersRoutes.ts`.
 *
 * DEPENDENCIES:
 *   - @google/genai (dynamic import for embedContent)
 *   - drizzle-orm (sql)
 *   - ../../db/index.ts (db as sqlDb)
 *   - ../middleware/llmPayloadScrubber.ts (scrubObject)
 *   - ./statutoryCorpus.ts (STATUTORY_BYLAW_CORPUS)
 *
 * AI AGENT NOTES:
 *   - Never log raw user/owner PII or GEMINI_API_KEY.
 *   - `indexWorkspaceRecordAsync` must never throw or block caller writes.
 * ============================================================
 */

import { sql } from 'drizzle-orm';
import { db as sqlDb } from '../../db/index.ts';
import { scrubObject } from '../middleware/llmPayloadScrubber.ts';
import {
  STATUTORY_BYLAW_CORPUS,
  type StatutoryClauseSeed,
  type StatutoryCorpusStatute,
} from './statutoryCorpus.ts';

export const EMBEDDING_MODEL = 'gemini-embedding-001';
export const EMBEDDING_DIMENSIONS = 768;

export type WorkspaceSourceType =
  | 'property_notes'
  | 'field_observations'
  | 'field_inspections'
  | 'statutory_dossiers';

export interface WorkspaceIndexInput {
  tenantId: string;
  ownerUid: string;
  sourceType: WorkspaceSourceType;
  sourceId: string;
  propertyId?: string | null;
  title: string;
  content: string;
  /** Optional raw structured payload (will be PII-scrubbed before text extraction/storage). */
  rawPayload?: Record<string, unknown> | null;
  /** Optional EPSG:4326 coordinates. Null Island [0,0] and invalid values are rejected. */
  lat?: number | string | null;
  lng?: number | string | null;
  metadata?: Record<string, unknown>;
}

export interface StoredBylawClause {
  id: string;
  statute: StatutoryCorpusStatute;
  clauseRef: string;
  title: string;
  body: string;
  zoningCodes: string[];
  sourceUrl: string;
  effectiveDate: string;
  embedding: number[] | null;
}

export interface StoredWorkspaceEmbedding {
  id: string;
  tenantId: string;
  ownerUid: string;
  sourceType: WorkspaceSourceType;
  sourceId: string;
  propertyId: string | null;
  title: string;
  content: string;
  center: [number, number] | null; // EPSG:4326 [lng, lat]
  embedding: number[] | null;
  metadata: Record<string, unknown>;
  updatedAt: string;
}

export type EmbedTextFn = (text: string) => Promise<number[] | null>;

export interface EmbeddingPipelineDeps {
  embedFn?: EmbedTextFn;
  sqlExecutor?: {
    execute: (query: ReturnType<typeof sql>) => Promise<unknown>;
  };
  isSqlActive?: () => boolean;
}

// ============================================================================
// In-memory deterministic fallback stores (used when SQL_HOST is unset/down)
// ============================================================================
const bylawMemoryStore = new Map<string, StoredBylawClause>();
const workspaceMemoryStore = new Map<string, StoredWorkspaceEmbedding>();

function ensureBylawMemorySeeded(): void {
  if (bylawMemoryStore.size > 0) return;
  for (const clause of STATUTORY_BYLAW_CORPUS) {
    bylawMemoryStore.set(clause.id, {
      ...clause,
      zoningCodes: [...clause.zoningCodes],
      embedding: null,
    });
  }
}

export function getBylawMemoryStore(): ReadonlyMap<string, StoredBylawClause> {
  ensureBylawMemorySeeded();
  return bylawMemoryStore;
}

export function getWorkspaceMemoryStore(): ReadonlyMap<string, StoredWorkspaceEmbedding> {
  return workspaceMemoryStore;
}

export function clearWorkspaceMemoryStoreForTests(): void {
  workspaceMemoryStore.clear();
}

export function resetBylawMemoryStoreForTests(): void {
  bylawMemoryStore.clear();
  ensureBylawMemorySeeded();
}

// ============================================================================
// Coordinate & PII Guardrails
// ============================================================================

/**
 * Validate EPSG:4326 coordinates. Rejects non-finite values, out-of-range
 * coordinates, and Null Island ([0, 0] within 0.001 deg).
 */
export function parseValidEpsg4326(
  lngRaw: number | string | null | undefined,
  latRaw: number | string | null | undefined
): [number, number] | null {
  if (lngRaw === null || lngRaw === undefined || lngRaw === '') return null;
  if (latRaw === null || latRaw === undefined || latRaw === '') return null;
  const lng = typeof lngRaw === 'number' ? lngRaw : Number(String(lngRaw).trim());
  const lat = typeof latRaw === 'number' ? latRaw : Number(String(latRaw).trim());
  if (!Number.isFinite(lng) || !Number.isFinite(lat)) return null;
  if (lng < -180 || lng > 180 || lat < -90 || lat > 90) return null;
  if (Math.abs(lng) < 0.001 && Math.abs(lat) < 0.001) return null;
  return [lng, lat];
}

/**
 * Deep-clone and scrub an object using canonical `scrubObject` from
 * `llmPayloadScrubber.ts` so zero `SCRUB_KEYS` survive into embeddings or prompts.
 * Fails closed if cloning/scrubbing throws.
 */
export function scrubWorkspacePayload<T>(payload: T): T {
  if (payload === null || payload === undefined) return payload;
  const cloned = structuredClone(payload);
  return scrubObject(cloned);
}

/**
 * Build scrubbed, bounded text for embedding a workspace record.
 */
export function buildScrubbedWorkspaceText(input: WorkspaceIndexInput): {
  title: string;
  content: string;
  metadata: Record<string, unknown>;
} {
  const scrubbedMeta = input.metadata
    ? scrubWorkspacePayload(input.metadata)
    : {};
  const scrubbedRaw = input.rawPayload
    ? scrubWorkspacePayload(input.rawPayload)
    : null;

  const title = String(input.title || '').trim().slice(0, 240);
  const parts: string[] = [];
  const baseContent = String(input.content || '').trim();
  if (baseContent) {
    parts.push(baseContent);
  }
  if (scrubbedRaw && typeof scrubbedRaw === 'object') {
    const serialized = flattenSafePayloadStrings(scrubbedRaw);
    if (serialized) {
      parts.push(serialized);
    }
  }

  const content = parts.join('\n').trim().slice(0, 6000);
  return {
    title,
    content,
    metadata: scrubbedMeta,
  };
}

function flattenSafePayloadStrings(obj: unknown, depth = 0): string {
  if (depth > 4 || obj === null || obj === undefined) return '';
  if (typeof obj === 'string') return obj.trim();
  if (typeof obj === 'number' || typeof obj === 'boolean') return String(obj);
  if (Array.isArray(obj)) {
    return obj
      .slice(0, 20)
      .map((item) => flattenSafePayloadStrings(item, depth + 1))
      .filter(Boolean)
      .join('; ');
  }
  if (typeof obj === 'object') {
    const entries: string[] = [];
    for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
      const rendered = flattenSafePayloadStrings(v, depth + 1);
      if (rendered) {
        entries.push(`${k}: ${rendered}`);
      }
    }
    return entries.join(' | ');
  }
  return '';
}

// ============================================================================
// Gemini embedContent client
// ============================================================================

/**
 * Format a numeric embedding vector as a pgvector literal string `[0.1,0.2,...]`.
 */
export function formatVectorLiteral(vector: number[]): string {
  if (!Array.isArray(vector) || vector.length === 0) {
    throw new Error('Vector must be a non-empty numeric array');
  }
  const safe = vector.map((n) => (Number.isFinite(n) ? Number(n.toFixed(8)) : 0));
  return `[${safe.join(',')}]`;
}

/**
 * Generate a 768-dimensional embedding vector via `@google/genai` `embedContent`.
 * Returns `null` when `GEMINI_API_KEY` is unconfigured or when the API call fails,
 * allowing deterministic lexical fallback to proceed cleanly.
 */
export async function embedText(
  text: string,
  deps?: Pick<EmbeddingPipelineDeps, 'embedFn'>
): Promise<number[] | null> {
  const cleanText = String(text || '').trim().slice(0, 8000);
  if (!cleanText) return null;

  if (deps?.embedFn) {
    return deps.embedFn(cleanText);
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return null;
  }

  try {
    const { GoogleGenAI } = await import('@google/genai');
    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build-rag',
        },
      },
    });

    const response = await ai.models.embedContent({
      model: EMBEDDING_MODEL,
      contents: cleanText,
      config: {
        outputDimensionality: EMBEDDING_DIMENSIONS,
      },
    });

    const values =
      response.embeddings?.[0]?.values ??
      (response as unknown as { embedding?: { values?: number[] } }).embedding?.values;

    if (!Array.isArray(values) || values.length === 0) {
      return null;
    }

    return values.map((v) => (Number.isFinite(v) ? v : 0));
  } catch (err) {
    console.warn('[RAG-EMBED] embedContent failed; falling back to lexical retrieval:', err instanceof Error ? err.message : err);
    return null;
  }
}

// ============================================================================
// Statutory Bylaw Seeding
// ============================================================================

export async function seedBylawClauses(
  clauses: readonly StatutoryClauseSeed[] = STATUTORY_BYLAW_CORPUS,
  deps?: EmbeddingPipelineDeps
): Promise<{ seeded: number; embedded: number; sqlPersisted: number }> {
  const sqlActive = deps?.isSqlActive ? deps.isSqlActive() : Boolean(process.env.SQL_HOST);
  const executor = deps?.sqlExecutor ?? sqlDb;

  let seeded = 0;
  let embedded = 0;
  let sqlPersisted = 0;

  for (const clause of clauses) {
    const textForEmbed = `${clause.clauseRef} — ${clause.title}\n${clause.body}`;
    const vector = await embedText(textForEmbed, deps);
    if (vector) embedded += 1;

    bylawMemoryStore.set(clause.id, {
      ...clause,
      zoningCodes: [...clause.zoningCodes],
      embedding: vector,
    });
    seeded += 1;

    if (sqlActive) {
      try {
        const vecLiteral = vector ? formatVectorLiteral(vector) : null;
        const zoningArraySql = sql.raw(
          `ARRAY[${clause.zoningCodes.map((z) => `'${z.replace(/'/g, "''")}'`).join(',')}]::text[]`
        );

        await executor.execute(sql`
          INSERT INTO rag.bylaw_clauses (
            id, statute, clause_ref, title, body, zoning_codes,
            source_url, effective_date, embedding, updated_at
          )
          VALUES (
            ${clause.id},
            ${clause.statute},
            ${clause.clauseRef},
            ${clause.title},
            ${clause.body},
            ${clause.zoningCodes.length > 0 ? zoningArraySql : sql`'{}'::text[]`},
            ${clause.sourceUrl},
            ${clause.effectiveDate}::date,
            ${vecLiteral}::vector,
            NOW()
          )
          ON CONFLICT (id) DO UPDATE SET
            statute = EXCLUDED.statute,
            clause_ref = EXCLUDED.clause_ref,
            title = EXCLUDED.title,
            body = EXCLUDED.body,
            zoning_codes = EXCLUDED.zoning_codes,
            source_url = EXCLUDED.source_url,
            effective_date = EXCLUDED.effective_date,
            embedding = COALESCE(EXCLUDED.embedding, rag.bylaw_clauses.embedding),
            updated_at = NOW()
        `);
        sqlPersisted += 1;
      } catch (err) {
        console.warn(`[RAG-SEED] SQL upsert failed for ${clause.id}:`, err instanceof Error ? err.message : err);
      }
    }
  }

  return { seeded, embedded, sqlPersisted };
}

// ============================================================================
// Workspace Record Indexing (Property Notes, Observations, Inspections, Dossiers)
// ============================================================================

export async function indexWorkspaceRecord(
  input: WorkspaceIndexInput,
  deps?: EmbeddingPipelineDeps
): Promise<StoredWorkspaceEmbedding | null> {
  const tenantId = String(input.tenantId || '').trim();
  const ownerUid = String(input.ownerUid || '').trim();
  const sourceId = String(input.sourceId || '').trim();

  // Deny-by-default: never index records without verified tenant & owner scope
  if (!tenantId || !ownerUid || !sourceId) {
    return null;
  }

  const scrubbed = buildScrubbedWorkspaceText(input);
  if (!scrubbed.title && !scrubbed.content) {
    return null;
  }

  const center = parseValidEpsg4326(input.lng, input.lat);
  const textToEmbed = `${scrubbed.title}\n${scrubbed.content}`.trim();
  const vector = await embedText(textToEmbed, deps);

  const id = `${tenantId}:${input.sourceType}:${sourceId}`;
  const nowIso = new Date().toISOString();
  const stored: StoredWorkspaceEmbedding = {
    id,
    tenantId,
    ownerUid,
    sourceType: input.sourceType,
    sourceId,
    propertyId: input.propertyId ? String(input.propertyId).trim() : null,
    title: scrubbed.title || `${input.sourceType} ${sourceId}`,
    content: scrubbed.content,
    center,
    embedding: vector,
    metadata: scrubbed.metadata,
    updatedAt: nowIso,
  };

  workspaceMemoryStore.set(id, stored);

  const sqlActive = deps?.isSqlActive ? deps.isSqlActive() : Boolean(process.env.SQL_HOST);
  const executor = deps?.sqlExecutor ?? sqlDb;

  if (sqlActive) {
    try {
      const vecLiteral = vector ? formatVectorLiteral(vector) : null;
      const metaJson = JSON.stringify(scrubbed.metadata);

      // Set session-local app.tenant_id so PostgreSQL RLS policies are satisfied
      await executor.execute(sql`SELECT set_config('app.tenant_id', ${tenantId}, true)`);

      if (center) {
        const [lng, lat] = center;
        await executor.execute(sql`
          INSERT INTO rag.workspace_embeddings (
            id, tenant_id, owner_uid, source_type, source_id, property_id,
            title, content, geom, embedding, metadata, updated_at
          )
          VALUES (
            ${id},
            ${tenantId},
            ${ownerUid},
            ${input.sourceType},
            ${sourceId},
            ${stored.propertyId},
            ${stored.title},
            ${stored.content},
            ST_SetSRID(ST_MakePoint(${lng}, ${lat}), 4326),
            ${vecLiteral}::vector,
            ${metaJson}::jsonb,
            NOW()
          )
          ON CONFLICT (tenant_id, source_type, source_id) DO UPDATE SET
            owner_uid = EXCLUDED.owner_uid,
            property_id = EXCLUDED.property_id,
            title = EXCLUDED.title,
            content = EXCLUDED.content,
            geom = EXCLUDED.geom,
            embedding = COALESCE(EXCLUDED.embedding, rag.workspace_embeddings.embedding),
            metadata = EXCLUDED.metadata,
            updated_at = NOW()
        `);
      } else {
        await executor.execute(sql`
          INSERT INTO rag.workspace_embeddings (
            id, tenant_id, owner_uid, source_type, source_id, property_id,
            title, content, geom, embedding, metadata, updated_at
          )
          VALUES (
            ${id},
            ${tenantId},
            ${ownerUid},
            ${input.sourceType},
            ${sourceId},
            ${stored.propertyId},
            ${stored.title},
            ${stored.content},
            NULL,
            ${vecLiteral}::vector,
            ${metaJson}::jsonb,
            NOW()
          )
          ON CONFLICT (tenant_id, source_type, source_id) DO UPDATE SET
            owner_uid = EXCLUDED.owner_uid,
            property_id = EXCLUDED.property_id,
            title = EXCLUDED.title,
            content = EXCLUDED.content,
            embedding = COALESCE(EXCLUDED.embedding, rag.workspace_embeddings.embedding),
            metadata = EXCLUDED.metadata,
            updated_at = NOW()
        `);
      }
    } catch (err) {
      const safeSourceType = String(input.sourceType ?? '').replace(/[\r\n]/g, ' ').slice(0, 64);
      const safeSourceId = String(sourceId ?? '').replace(/[\r\n]/g, ' ').slice(0, 128);
      console.warn(
        '[RAG-INDEX] SQL workspace embedding upsert failed:',
        safeSourceType,
        safeSourceId,
        err instanceof Error ? err.message : String(err)
      );
    }
  }

  return stored;
}

/**
 * Fire-and-forget asynchronous workspace indexer for write hooks.
 * Never throws or blocks the caller's primary persistence transaction.
 */
export function indexWorkspaceRecordAsync(
  input: WorkspaceIndexInput,
  deps?: EmbeddingPipelineDeps
): void {
  void indexWorkspaceRecord(input, deps).catch((err) => {
    const safeSourceType = String(input.sourceType ?? '').replace(/[\r\n]/g, ' ').slice(0, 64);
    const safeSourceId = String(input.sourceId ?? '').replace(/[\r\n]/g, ' ').slice(0, 128);
    console.warn(
      '[RAG-INDEX-ASYNC] Non-blocking indexing error:',
      safeSourceType,
      safeSourceId,
      err instanceof Error ? err.message : String(err)
    );
  });
}
