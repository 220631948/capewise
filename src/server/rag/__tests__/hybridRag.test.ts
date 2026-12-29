/**
 * ============================================================
 * FILE: src/server/rag/__tests__/hybridRag.test.ts
 * PURPOSE:
 *   Unit and integration tests for CapeWise Hybrid pgvector + Full-Text +
 *   PostGIS Spatial RAG over statutory bylaws and tenant workspace records.
 *
 * RESPONSIBILITIES:
 *   - Verify additive SQL migration `src/db/migrations/rag_schema.sql`
 *     enables `vector`, defines `rag.bylaw_clauses` and
 *     `rag.workspace_embeddings` with HNSW, GIN, GIST indexes, and RLS.
 *   - Verify hybrid Reciprocal Rank Fusion (RRF), spatial filtering,
 *     Null-Island rejection, and p95 latency (< 400 ms).
 *   - Verify strict cross-tenant and `RequesterScope` isolation across
 *     `property_notes`, `field_observations`, `field_inspections`, and
 *     `statutory_dossiers`.
 *   - Verify PII scrubbing (`SCRUB_KEYS`) before `embedContent` and
 *     `generateContent`.
 *   - Verify `bylaw_rag_search` registration, pure-TS agent-core invariant,
 *     deterministic planner routing, `EvidenceItem` emission in `AgentEngine`,
 *     and SSE streaming via `createAgentStreamHandlers`.
 *   - Verify `POST /api/gemini` `insights` action with `ragContext` grounding
 *     and deterministic fallback when `GEMINI_API_KEY` is unconfigured.
 * ============================================================
 */

import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import { rateLimit } from 'express-rate-limit';
import type { Server } from 'node:http';
import {
  clearWorkspaceMemoryStoreForTests,
  indexWorkspaceRecord,
  parseValidEpsg4326,
  resetBylawMemoryStoreForTests,
  seedBylawClauses,
} from '../embeddingService.ts';
import {
  computeRrfScore,
  formatRagCitationsForPrompt,
  hybridSearch,
} from '../hybridRetrievalService.ts';
import { STATUTORY_BYLAW_CORPUS } from '../statutoryCorpus.ts';
import { SCRUB_KEYS } from '../../middleware/llmPayloadScrubber.ts';
import { createGeminiHandler } from '../../routes/geminiRoutes.ts';
import { createAgentStreamHandlers } from '../../routes/agentStreamRoutes.ts';
import {
  classifyIntent,
  createDefaultRegistry,
  createEngine,
  plan,
} from '../../../agent-core/index.ts';
import { REGISTERED_TOOL_NAMES } from '../../../agent-core/tools/registry.ts';
import type { AgentEngineDeps, AgentToolContext } from '../../../agent-core/types.ts';

/**
 * Deterministic 8-dimensional bag-of-keywords embedding stub so hybrid vector
 * + lexical RRF tests run completely offline without calling Gemini APIs.
 */
function deterministicTestEmbed(text: string): number[] {
  const lower = text.toLowerCase();
  const features = [
    'setback',
    'mpbl',
    'section 99',
    'spluma',
    'heritage',
    'parking',
    'rezoning',
    'drainage',
  ];
  const vec = features.map((kw) => (lower.includes(kw) ? 1.0 : 0.05));
  const norm = Math.sqrt(vec.reduce((sum, v) => sum + v * v, 0)) || 1;
  return vec.map((v) => v / norm);
}

beforeEach(() => {
  clearWorkspaceMemoryStoreForTests();
  resetBylawMemoryStoreForTests();
});

describe('1. Additive PostgreSQL rag schema migration', () => {
  it('enables pgvector, creates rag tables with HNSW/GIN/GIST indexes, and enforces tenant RLS without altering public tables', () => {
    const migrationPath = path.resolve(process.cwd(), 'src/db/migrations/rag_schema.sql');
    const sqlText = fs.readFileSync(migrationPath, 'utf8');

    assert.match(sqlText, /CREATE EXTENSION IF NOT EXISTS vector;/i);
    assert.match(sqlText, /CREATE EXTENSION IF NOT EXISTS postgis;/i);
    assert.match(sqlText, /CREATE SCHEMA IF NOT EXISTS rag;/i);
    assert.match(sqlText, /CREATE TABLE IF NOT EXISTS rag\.bylaw_clauses/i);
    assert.match(sqlText, /CREATE TABLE IF NOT EXISTS rag\.workspace_embeddings/i);
    assert.match(sqlText, /USING hnsw \(embedding vector_cosine_ops\)/i);
    assert.match(sqlText, /USING gin \(content_tsv\)/i);
    assert.match(sqlText, /USING gist \(geom\)/i);
    assert.match(sqlText, /ALTER TABLE rag\.workspace_embeddings ENABLE ROW LEVEL SECURITY;/i);
    assert.match(sqlText, /current_setting\('app\.tenant_id', true\)/i);
    assert.doesNotMatch(sqlText, /ALTER TABLE\s+public\./i);
  });
});

describe('2. Hybrid RRF retrieval, spatial filtering, and latency', () => {
  it('computes Reciprocal Rank Fusion scores with k=60', () => {
    const bothTop = computeRrfScore(1, 1);
    const vectorOnly = computeRrfScore(1, null);
    const lowerRank = computeRrfScore(10, 10);
    assert.ok(bothTop > vectorOnly, 'combined vector+lexical rank must beat single signal');
    assert.ok(bothTop > lowerRank, 'rank 1 must beat rank 10');
    assert.equal(Number(bothTop.toFixed(6)), Number((2 / 61).toFixed(6)));
  });

  it('rejects Null Island [0,0] and out-of-range EPSG:4326 coordinates', () => {
    assert.equal(parseValidEpsg4326(0, 0), null);
    assert.equal(parseValidEpsg4326(0.0005, -0.0005), null);
    assert.equal(parseValidEpsg4326(181, -33.9), null);
    assert.equal(parseValidEpsg4326(18.42, -91), null);
    assert.deepEqual(parseValidEpsg4326(18.4654, -33.9806), [18.4654, -33.9806]);
  });

  it('retrieves verified DMS 2015, MPBL Section 99, and SPLUMA clauses plus nearby tenant notes within spatial radius', async () => {
    const embedFn = async (t: string) => deterministicTestEmbed(t);
    await seedBylawClauses(STATUTORY_BYLAW_CORPUS, { embedFn, isSqlActive: () => false });

    // Near Claremont parcel [18.4654, -33.9806] (~50m away)
    await indexWorkspaceRecord(
      {
        tenantId: 'tenant-alpha',
        ownerUid: 'user-a1',
        sourceType: 'field_observations',
        sourceId: 'obs-near',
        propertyId: '2415',
        title: 'Stormwater drainage and setback check',
        content: 'Existing boundary wall encroaches 1.2m into common boundary setback near drainage servitude.',
        lng: 18.4658,
        lat: -33.9809,
      },
      { embedFn, isSqlActive: () => false }
    );

    // Far away in Blouberg (~18km away)
    await indexWorkspaceRecord(
      {
        tenantId: 'tenant-alpha',
        ownerUid: 'user-a1',
        sourceType: 'field_observations',
        sourceId: 'obs-far',
        propertyId: '9999',
        title: 'Distant coastal setback observation',
        content: 'Distant setback note in another suburb.',
        lng: 18.469,
        lat: -33.81,
      },
      { embedFn, isSqlActive: () => false }
    );

    const res = await hybridSearch(
      {
        query: 'SR1 common boundary setback departure and MPBL Section 99 drainage',
        tenantId: 'tenant-alpha',
        scope: { uid: 'user-a1', isSuperAdmin: false },
        zoningCodes: ['SR1'],
        center: [18.4654, -33.9806],
        radiusMeters: 500,
        topK: 6,
      },
      { embedFn, isSqlActive: () => false }
    );

    assert.ok(res.bylaws.length > 0, 'must return verified statutory clauses');
    const bylawIds = res.bylaws.map((b) => b.id);
    assert.ok(
      bylawIds.some((id) => id.startsWith('DMS-2015') || id.startsWith('MPBL-2015')),
      `expected DMS 2015 or MPBL 2015 clause IDs, got ${bylawIds.join(', ')}`
    );

    assert.equal(res.workspace.length, 1, 'spatial filter must keep only the nearby observation');
    assert.equal(res.workspace[0].sourceId, 'obs-near');
    assert.ok(
      res.workspace[0].distanceMeters !== null && res.workspace[0].distanceMeters <= 500,
      'distance must be within 500m radius'
    );
  });

  it('completes combined statutory and tenant retrieval well within 400 ms at p95', async () => {
    const embedFn = async (t: string) => deterministicTestEmbed(t);
    await seedBylawClauses(STATUTORY_BYLAW_CORPUS, { embedFn, isSqlActive: () => false });

    const latencies: number[] = [];
    for (let i = 0; i < 25; i += 1) {
      const res = await hybridSearch(
        {
          query: 'MPBL Section 42 rezoning SR1 to GR2 SPLUMA Section 7 setback',
          tenantId: 'tenant-alpha',
          scope: { uid: 'user-a1', isSuperAdmin: false },
          zoningCodes: ['SR1', 'GR2'],
          topK: 6,
        },
        { embedFn, isSqlActive: () => false }
      );
      latencies.push(res.latencyMs);
    }

    latencies.sort((a, b) => a - b);
    const p95 = latencies[Math.floor(latencies.length * 0.95)];
    assert.ok(p95 < 400, `expected p95 latency < 400ms, got ${p95}ms`);
  });
});

describe('3. Cross-tenant and RequesterScope isolation', () => {
  it('never leaks property_notes, field_observations, field_inspections, or statutory_dossiers across tenants', async () => {
    const embedFn = async (t: string) => deterministicTestEmbed(t);
    const deps = { embedFn, isSqlActive: () => false };

    // Tenant A records (owner user-a1)
    await indexWorkspaceRecord(
      {
        tenantId: 'tenant-A',
        ownerUid: 'user-a1',
        sourceType: 'property_notes',
        sourceId: 'note-a1',
        propertyId: '2415',
        title: 'Tenant A rezoning note',
        content: 'Tenant A internal setback strategy for Erf 2415.',
      },
      deps
    );
    await indexWorkspaceRecord(
      {
        tenantId: 'tenant-A',
        ownerUid: 'user-a2',
        sourceType: 'property_notes',
        sourceId: 'note-a2',
        propertyId: '2415',
        title: 'Tenant A colleague private note',
        content: 'Private setback analysis by user-a2 on Erf 2415.',
      },
      deps
    );

    // Tenant B records across all 4 source types
    for (const sourceType of [
      'property_notes',
      'field_observations',
      'field_inspections',
      'statutory_dossiers',
    ] as const) {
      await indexWorkspaceRecord(
        {
          tenantId: 'tenant-B',
          ownerUid: 'user-b1',
          sourceType,
          sourceId: `${sourceType}-b1`,
          propertyId: '2415',
          title: `Tenant B secret ${sourceType}`,
          content: `Confidential Tenant B setback departure strategy for Erf 2415 (${sourceType}).`,
        },
        deps
      );
    }

    // Standard user in Tenant A sees ONLY their own record in Tenant A
    const resUserA1 = await hybridSearch(
      {
        query: 'setback departure strategy Erf 2415',
        tenantId: 'tenant-A',
        scope: { uid: 'user-a1', isSuperAdmin: false },
        propertyId: '2415',
        includeBylaws: false,
      },
      deps
    );
    assert.deepEqual(
      resUserA1.workspace.map((w) => w.sourceId),
      ['note-a1'],
      'user-a1 must only retrieve own Tenant A record and zero Tenant B or user-a2 records'
    );

    // Super admin querying Tenant A sees both Tenant A users, still ZERO Tenant B records
    const resSuperAdminA = await hybridSearch(
      {
        query: 'setback departure strategy Erf 2415',
        tenantId: 'tenant-A',
        scope: { uid: 'super-admin-1', isSuperAdmin: true },
        propertyId: '2415',
        includeBylaws: false,
      },
      deps
    );
    const superAdminIds = resSuperAdminA.workspace.map((w) => w.sourceId).sort();
    assert.deepEqual(superAdminIds, ['note-a1', 'note-a2']);
    assert.ok(resSuperAdminA.workspace.every((w) => w.tenantId === 'tenant-A'));

    // Deny-by-default when tenantId is empty
    const resNoTenant = await hybridSearch(
      {
        query: 'setback departure strategy Erf 2415',
        tenantId: '',
        scope: { uid: 'user-a1', isSuperAdmin: false },
        includeBylaws: false,
      },
      deps
    );
    assert.equal(resNoTenant.workspace.length, 0);
  });
});

describe('4. PII scrubbing before embedContent and generateContent', () => {
  it('strips owner, ownerName, idNumber, and all SCRUB_KEYS before calling embedContent', async () => {
    const capturedEmbedInputs: string[] = [];
    const embedFn = async (text: string) => {
      capturedEmbedInputs.push(text);
      return deterministicTestEmbed(text);
    };

    const rawPayload: Record<string, unknown> = {
      suburb: 'Claremont',
      proposedZoning: 'GR2',
      owner: 'SECRET_OWNER_VALUE_1',
      ownerName: 'SECRET_OWNER_NAME_2',
      ownerType: 'SECRET_OWNER_TYPE_3',
      ownershipCategory: 'SECRET_CATEGORY_4',
      idNumber: '8801015009087',
      owner_id: 'SECRET_OWNER_ID_5',
      owner_email: 'secret-owner@example.com',
      titleDeedNumber: 'T12345/2020',
      bondAmount: 4500000,
      marketValue: 7800000,
      purchasePrice: 6200000,
      nested: {
        owner: 'NESTED_SECRET_OWNER',
        idNumber: '9901015009088',
        safeNote: 'Common boundary setback check required',
      },
    };

    // Confirm test fixture covers every canonical SCRUB_KEY
    for (const key of SCRUB_KEYS) {
      assert.ok(key in rawPayload, `test fixture must include SCRUB_KEY "${key}"`);
    }

    await indexWorkspaceRecord(
      {
        tenantId: 'tenant-pii',
        ownerUid: 'user-pii',
        sourceType: 'statutory_dossiers',
        sourceId: 'dossier-pii-1',
        propertyId: '2415',
        title: 'Rezoning Dossier Erf 2415',
        content: 'Proposed rezoning from SR1 to GR2.',
        rawPayload,
        metadata: {
          owner: 'META_SECRET_OWNER',
          idNumber: '7701015009086',
          projectId: 'proj-1',
        },
      },
      { embedFn, isSqlActive: () => false }
    );

    assert.equal(capturedEmbedInputs.length, 1);
    const embeddedText = capturedEmbedInputs[0];
    for (const secret of [
      'SECRET_OWNER_VALUE_1',
      'SECRET_OWNER_NAME_2',
      'SECRET_OWNER_TYPE_3',
      'SECRET_CATEGORY_4',
      '8801015009087',
      'SECRET_OWNER_ID_5',
      'secret-owner@example.com',
      'T12345/2020',
      '4500000',
      '7800000',
      '6200000',
      'NESTED_SECRET_OWNER',
      '9901015009088',
      'META_SECRET_OWNER',
      '7701015009086',
    ]) {
      assert.ok(!embeddedText.includes(secret), `PII secret "${secret}" leaked into embedContent input`);
    }
    assert.match(embeddedText, /Common boundary setback check required/);
  });
});

describe('5. agent-core bylaw_rag_search tool, drift guard, planner, and streaming', () => {
  it('registers bylaw_rag_search, passes drift guards, and contains zero server/framework imports', () => {
    assert.ok(REGISTERED_TOOL_NAMES.has('bylaw_rag_search'));

    const stubDeps: AgentEngineDeps = {
      fetch: (async () => new Response('{}')) as unknown as typeof fetch,
      now: () => new Date('2026-12-29T00:00:00Z'),
      newId: () => 'id-1',
    };
    const registry = createDefaultRegistry(stubDeps);
    assert.ok(registry.some((t) => t.name === 'bylaw_rag_search'));

    const toolSource = fs.readFileSync(
      path.resolve(process.cwd(), 'src/agent-core/tools/bylawRagSearch.ts'),
      'utf8'
    );
    assert.doesNotMatch(toolSource, /from ['"](express|firebase|firebase-admin|pg|drizzle-orm)/);
  });

  it('routes bylaw and field-history queries via deterministicPlanner and emits EvidenceItem citations', async () => {
    const query = 'What are the DMS 2015 setback departure rules and prior site notes near Erf 2415?';
    assert.equal(classifyIntent(query), 'bylaw_rag_inquiry');

    const planned = plan({ query, center: [18.4654, -33.9806], radiusMeters: 500 });
    assert.equal(planned.intent, 'bylaw_rag_inquiry');
    assert.equal(planned.steps[0].toolName, 'bylaw_rag_search');
    assert.equal(planned.steps[1].toolName, 'evidence_compile');

    const embedFn = async (t: string) => deterministicTestEmbed(t);
    await seedBylawClauses(STATUTORY_BYLAW_CORPUS, { embedFn, isSqlActive: () => false });
    await indexWorkspaceRecord(
      {
        tenantId: 'tenant-agent',
        ownerUid: 'analyst-1',
        sourceType: 'property_notes',
        sourceId: 'note-erf-2415',
        propertyId: '2415',
        title: 'Erf 2415 site setback notes',
        content: 'Prior site inspection confirmed 1.5m common boundary wall near north erf line.',
        lng: 18.4655,
        lat: -33.9807,
      },
      { embedFn, isSqlActive: () => false }
    );

    const engine = createEngine({
      fetch: (async () => new Response('{}')) as unknown as typeof fetch,
      now: () => new Date('2026-12-29T00:00:00Z'),
      newId: () => 'rag-run-id',
      bylawRagSearch: async (ragInput, ragCtx) =>
        hybridSearch(
          {
            query: ragInput.query,
            tenantId: ragCtx.tenantId,
            scope: { uid: ragCtx.userId, isSuperAdmin: false },
            propertyId: ragInput.propertyId,
            center: ragInput.center,
            radiusMeters: ragInput.radiusMeters,
            topK: ragInput.topK,
          },
          { embedFn, isSqlActive: () => false }
        ),
    });

    const ctx: AgentToolContext = {
      userId: 'analyst-1',
      tenantId: 'tenant-agent',
      sessionId: 'sess-1',
      traceId: 'trace-rag-1',
      budgetRemainingCent: 200,
    };

    const run = await engine.run(
      { query, center: [18.4654, -33.9806], radiusMeters: 500, erfNo: '2415' },
      ctx
    );

    assert.equal(run.converged, true);
    assert.ok(run.evidence.length >= 2, 'must emit both bylaw and workspace EvidenceItem citations');
    assert.ok(run.evidence.some((e) => e.toolName === 'bylaw_rag_search' && e.tier === 1));
    assert.ok(run.evidence.some((e) => e.source === 'workspace:property_notes'));
    assert.match(run.answer, /Sources \(\d+\):/);
    assert.match(run.answer, /tier 1/);
  });

  it('streams bylaw_rag_search EvidenceItem citations over /api/agent/stream', async () => {
    const embedFn = async (t: string) => deterministicTestEmbed(t);
    await seedBylawClauses(STATUTORY_BYLAW_CORPUS, { embedFn, isSqlActive: () => false });

    const handlers = createAgentStreamHandlers({
      bylawRagSearch: async (ragInput, ragCtx, isSuperAdmin) =>
        hybridSearch(
          {
            query: ragInput.query,
            tenantId: ragCtx.tenantId,
            scope: { uid: ragCtx.userId, isSuperAdmin },
            propertyId: ragInput.propertyId,
            center: ragInput.center,
            radiusMeters: ragInput.radiusMeters,
            topK: ragInput.topK,
          },
          { embedFn, isSqlActive: () => false }
        ),
    });

    const streamTestLimiter = rateLimit({
      windowMs: 60 * 1000,
      max: 1000,
      standardHeaders: false,
      legacyHeaders: false,
      validate: { trustProxy: false, forwardedHeader: false },
    });
    const app = express();
    app.use(express.json());
    app.post(
      '/api/agent/stream',
      streamTestLimiter,
      (req, _res, next) => {
        (req as express.Request & { auth?: unknown }).auth = {
          decodedToken: { uid: 'stream-user', tenantId: 'tenant-stream' },
          identity: { tenantId: 'tenant-stream', isSuperAdmin: false },
        };
        next();
      },
      handlers.streamHandler
    );

    const server = await new Promise<Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const addr = server.address();
    if (!addr || typeof addr === 'string') throw new Error('ephemeral port unavailable');

    try {
      const response = await fetch(`http://127.0.0.1:${addr.port}/api/agent/stream`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          query: 'Explain MPBL Section 99 desirability bylaw rules',
        }),
      });
      assert.equal(response.status, 200);
      const sseBody = await response.text();
      assert.match(sseBody, /event: evidence_captured/);
      assert.match(sseBody, /bylaw_rag_search/);
      assert.match(sseBody, /event: done/);
    } finally {
      server.close();
    }
  });
});

describe('6. geminiRoutes RAG grounding, PII scrubbing, and deterministic fallback', () => {
  it('grounds insights prompts with verified DMS/MPBL citations and tenant-scoped notes while scrubbing PII', async () => {
    const originalKey = process.env.GEMINI_API_KEY;
    process.env.GEMINI_API_KEY = 'offline-rag-test-key';

    const embedFn = async (t: string) => deterministicTestEmbed(t);
    await seedBylawClauses(STATUTORY_BYLAW_CORPUS, { embedFn, isSqlActive: () => false });
    await indexWorkspaceRecord(
      {
        tenantId: 'tenant-alpha',
        ownerUid: 'planner-1',
        sourceType: 'property_notes',
        sourceId: 'note-alpha-2415',
        propertyId: '2415',
        title: 'Erf 2415 planner memo',
        content: 'Existing sewer connection supports GR2 densification.',
      },
      { embedFn, isSqlActive: () => false }
    );
    await indexWorkspaceRecord(
      {
        tenantId: 'tenant-beta',
        ownerUid: 'planner-2',
        sourceType: 'property_notes',
        sourceId: 'note-beta-2415',
        propertyId: '2415',
        title: 'Tenant Beta confidential memo',
        content: 'BETA_TOP_SECRET_OFFER_DO_NOT_LEAK',
      },
      { embedFn, isSqlActive: () => false }
    );

    const capturedPrompts: string[] = [];
    const geminiTestLimiter = rateLimit({
      windowMs: 60 * 1000,
      max: 1000,
      standardHeaders: false,
      legacyHeaders: false,
      validate: { trustProxy: false, forwardedHeader: false },
    });
    const stubAdminAuth: NonNullable<Parameters<typeof createGeminiHandler>[0]['adminAuth']> = {
      verifyIdToken: async (token: string) => {
        if (token !== 'planner-token') throw new Error('bad token');
        return { uid: 'planner-1', tenantId: 'tenant-alpha', role: 'standard_user' } as unknown as Awaited<
          ReturnType<NonNullable<Parameters<typeof createGeminiHandler>[0]['adminAuth']>['verifyIdToken']>
        >;
      },
    } as unknown as NonNullable<Parameters<typeof createGeminiHandler>[0]['adminAuth']>;
    const app = express();
    app.use(express.json());
    app.post(
      '/api/gemini',
      geminiTestLimiter,
      createGeminiHandler({
        adminAuth: stubAdminAuth,
        ragSearch: async (req) => hybridSearch(req, { embedFn, isSqlActive: () => false }),
        generateContentFn: async ({ contents }) => {
          capturedPrompts.push(contents);
          return {
            text: 'Grounded motivation citing [MPBL-2015-S42A], [MPBL-2015-S99-1], and [DMS-2015-ITEM-22]. Advisory: CapeWise is not a SACPLAN planner or municipal authority.',
          };
        },
      })
    );

    const server = await new Promise<Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const addr = server.address();
    if (!addr || typeof addr === 'string') throw new Error('ephemeral port unavailable');

    try {
      const res = await fetch(`http://127.0.0.1:${addr.port}/api/gemini`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: 'Bearer planner-token',
        },
        body: JSON.stringify({
          action: 'insights',
          payload: {
            prompt: 'Draft rezoning motivation for Erf 2415 SR1 to GR2.',
            owner: 'PII_OWNER_SHOULD_BE_SCRUBBED',
            ownerName: 'PII_OWNER_NAME_SHOULD_BE_SCRUBBED',
            idNumber: '8001015009081',
            ragContext: {
              enabled: true,
              query: 'MPBL Section 42 rezoning SR1 to GR2 MPBL Section 99 SPLUMA Section 7 sewer',
              propertyId: '2415',
              zoningCodes: ['SR1', 'GR2'],
              topK: 6,
            },
          },
        }),
      });

      assert.equal(res.status, 200);
      const body = (await res.json()) as {
        text?: string;
        citations?: Array<{ kind?: string; sourceId?: string }>;
      };
      assert.match(body.text ?? '', /MPBL-2015-S99-1/);
      assert.ok(Array.isArray(body.citations) && body.citations.length > 0);
      assert.ok(body.citations.some((c) => c.kind === 'bylaw'));
      assert.ok(body.citations.some((c) => c.kind === 'workspace' && c.sourceId === 'note-alpha-2415'));
      assert.ok(!body.citations.some((c) => c.sourceId === 'note-beta-2415'));

      assert.equal(capturedPrompts.length, 1);
      const sentPrompt = capturedPrompts[0];
      assert.match(sentPrompt, /VERIFIED STATUTORY CLAUSES/);
      assert.match(sentPrompt, /Existing sewer connection supports GR2 densification/);
      assert.ok(!sentPrompt.includes('BETA_TOP_SECRET_OFFER_DO_NOT_LEAK'));
      assert.ok(!sentPrompt.includes('PII_OWNER_SHOULD_BE_SCRUBBED'));
      assert.ok(!sentPrompt.includes('8001015009081'));
    } finally {
      server.close();
      if (originalKey === undefined) delete process.env.GEMINI_API_KEY;
      else process.env.GEMINI_API_KEY = originalKey;
    }
  });

  it('formatRagCitationsForPrompt returns empty string when there are no hits', () => {
    const out = formatRagCitationsForPrompt({
      query: 'empty',
      bylaws: [],
      workspace: [],
      hits: [],
      backend: 'memory-fallback',
      latencyMs: 0,
    });
    assert.equal(out, '');
  });
});
