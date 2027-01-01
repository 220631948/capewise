/**
 * ============================================================
 * FILE: src/server/rag/lexicalRagService.test.ts
 * PURPOSE:
 *   End-to-end verification suite for Zero-Extension PostgreSQL
 *   Lexical RAG for Bylaws and Notes. Tests SQL migration contracts,
 *   statutory clause ranking, Firestore keyword fallback, spatial
 *   proximity filtering, multi-tenant isolation, PII scrubbing,
 *   agent-core `bylaw_rag_search` registration & streaming, and
 *   Gemini/RezoningWizard grounding.
 *
 * RESPONSIBILITIES:
 *   - Verify reversible SQL migration requires zero new extensions
 *   - Verify DMS 2015, MPBL Section 99/42, and SPLUMA clause ranking
 *   - Verify Firestore keyword + radius fallback when SQL_HOST is unset
 *   - Verify strict cross-tenant and RequesterScope isolation
 *   - Verify zero SCRUB_KEYS PII fields reach ai.models.generateContent
 *   - Verify bylaw_rag_search registration, planner routing, and SSE citations
 *   - Verify RezoningWizard grounding metadata and deterministic fallback
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path, express
 *   - src/server/rag/lexicalRagService.ts
 *   - src/db/operations.ts
 *   - src/agent-core/*
 *   - src/server/routes/geminiRoutes.ts
 *   - src/server/routes/agentStreamRoutes.ts
 *   - src/server/middleware/llmPayloadScrubber.ts
 *
 * CHANGE NOTES:
 *   - Created for zero-extension PostgreSQL lexical RAG for bylaws and notes.
 *   - Added regression tests for parallel RAG execution, stored search_tsv
 *     UNION ALL SQL generation, conditional predicates, and bounded Firestore
 *     fallback with .select()/.limit() and precomputed trigrams.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import type { Server } from 'node:http';
import { PgDialect } from 'drizzle-orm/pg-core';
import {
  retrieveBylawsAndNotes,
  rankClausesInMemory,
  scrubWorkspaceRecordForLlm,
  queryClausesFromPostgres,
  resetPgTrgmCacheForTests,
} from './lexicalRagService.ts';
import {
  searchWorkspaceRecords,
  FIRESTORE_FALLBACK_MAX_DOCS_PER_COLLECTION,
  computeFirestoreFallbackLimit,
  resetWorkspaceSearchTsvCacheForTests,
  type WorkspaceSearchSqlTx,
} from '../../db/operations.ts';
import { runLexicalRagMigrationAndSeed } from '../../../scripts/seed-lexical-rag.ts';
import { BYLAW_CLAUSES_CORPUS } from '../../data/bylawClausesCorpus.ts';
import {
  createEngine,
  REGISTERED_TOOL_NAMES,
  createDefaultRegistry,
  classifyIntent,
  plan,
} from '../../agent-core/index.ts';
import { createGeminiHandler } from '../routes/geminiRoutes.ts';
import { createAgentStreamHandlers } from '../routes/agentStreamRoutes.ts';
import { SCRUB_KEYS } from '../middleware/llmPayloadScrubber.ts';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

/** Minimal in-memory Firestore stub supporting .collection(name).where(f, '==', v).get() */
function createMockFirestore(collections: Record<string, Array<Record<string, unknown>>>) {
  return {
    collection(name: string) {
      const docs = collections[name] ?? [];
      const filters: Array<{ field: string; value: unknown }> = [];
      const queryObj = {
        where(field: string, _op: string, value: unknown) {
          filters.push({ field, value });
          return queryObj;
        },
        async get() {
          const matched = docs.filter((d) =>
            filters.every((f) => d[f.field] === f.value)
          );
          return {
            forEach(cb: (doc: { id: string; data: () => Record<string, unknown> }) => void) {
              for (const row of matched) {
                cb({ id: String(row.id ?? ''), data: () => ({ ...row }) });
              }
            },
          };
        },
      };
      return queryObj;
    },
  };
}

describe('SQL migration contract (zero new extensions, reversible)', () => {
  const upSql = fs.readFileSync(
    path.join(rootDir, 'src/db/migrations/lexical_rag_schema.sql'),
    'utf8'
  );
  const downSql = fs.readFileSync(
    path.join(rootDir, 'src/db/migrations/lexical_rag_schema.down.sql'),
    'utf8'
  );

  it('creates rag.bylaw_clauses with generated tsvector GIN index and zoning_tags', () => {
    assert.match(upSql, /CREATE SCHEMA IF NOT EXISTS rag/i);
    assert.match(upSql, /CREATE TABLE IF NOT EXISTS rag\.bylaw_clauses/i);
    assert.match(upSql, /zoning_tags\s+TEXT\[\]/i);
    assert.match(upSql, /section_number\s+TEXT\s+NOT NULL/i);
    assert.match(upSql, /search_tsv\s+TSVECTOR\s+GENERATED ALWAYS AS/i);
    assert.match(upSql, /idx_bylaw_clauses_search_tsv_gin[\s\S]*USING GIN \(search_tsv\)/i);
  });

  it('adds generated tsvector GIN indexes and tenant RLS to workspace tables', () => {
    for (const table of ['property_notes', 'field_observations', 'field_inspections']) {
      assert.match(upSql, new RegExp(`ALTER TABLE public\\.${table}`, 'i'));
      assert.match(upSql, new RegExp(`idx_${table}_search_tsv_gin`, 'i'));
      assert.match(
        upSql,
        new RegExp(`ALTER TABLE public\\.${table} ENABLE ROW LEVEL SECURITY`, 'i')
      );
    }
    assert.match(upSql, /current_setting\('app\.tenant_id', true\)/i);
  });

  it('does not invoke CREATE EXTENSION (zero new extensions, no superuser required)', () => {
    const executableSql = upSql
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/--.*$/gm, '');
    assert.doesNotMatch(executableSql, /\bCREATE\s+EXTENSION\b/i);
  });

  it('provides a reversible down migration dropping indexes, columns, and rag schema', () => {
    assert.match(downSql, /DROP SCHEMA IF EXISTS rag CASCADE/i);
    assert.match(downSql, /ALTER TABLE IF EXISTS public\.property_notes DROP COLUMN IF EXISTS search_tsv/i);
    assert.match(downSql, /ALTER TABLE IF EXISTS public\.field_observations DROP COLUMN IF EXISTS search_tsv/i);
    assert.match(downSql, /ALTER TABLE IF EXISTS public\.field_inspections DROP COLUMN IF EXISTS search_tsv/i);
  });
});

describe('Lexical & spatial RAG retrieval (Firestore fallback when SQL_HOST unset)', () => {
  const mockDb = createMockFirestore({
    property_notes: [
      {
        id: 'note-1',
        propertyId: '1042',
        tenantId: 'tenant-alpha',
        userUid: 'user-a1',
        title: 'Heritage and height setback review',
        content: 'Common boundary setback departure discussed with neighbour on Erf 1042.',
        isArchived: false,
        owner: 'SECRET OWNER NAME',
        idNumber: '8001015009087',
        owner_email: 'owner@example.com',
        titleDeedNumber: 'T12345/2020',
        bondAmount: 2500000,
        marketValue: 4200000,
        purchasePrice: 3800000,
        userEmail: 'planner@alpha.co.za',
      },
      {
        id: 'note-other-tenant',
        propertyId: '1042',
        tenantId: 'tenant-beta',
        userUid: 'user-b1',
        title: 'Confidential competitor bid',
        content: 'Tenant Beta private rezoning strategy for Erf 1042 setback.',
        isArchived: false,
      },
      {
        id: 'note-other-user-same-tenant',
        propertyId: '1042',
        tenantId: 'tenant-alpha',
        userUid: 'user-a2',
        title: 'Colleague private note',
        content: 'Separate owner uid note on Erf 1042.',
        isArchived: false,
      },
    ],
    field_observations: [
      {
        id: 'obs-near',
        propertyId: '1042',
        tenantId: 'tenant-alpha',
        userUid: 'user-a1',
        observationText: 'Existing boundary wall height exceeds 2.1m along north common boundary.',
        riskRating: 'medium',
        lat: '-33.9250',
        lng: '18.4242',
      },
      {
        id: 'obs-far',
        propertyId: '9999',
        tenantId: 'tenant-alpha',
        userUid: 'user-a1',
        observationText: 'Boundary wall observation far away in Somerset West.',
        riskRating: 'low',
        lat: '-34.0800',
        lng: '18.8500',
      },
    ],
    field_inspections: [
      {
        id: 'insp-1',
        parcelId: '1042',
        tenantId: 'tenant-alpha',
        surveyorUserId: 'user-a1',
        observedLandUse: 'single_residential',
        buildingCondition: 'good',
        notes: 'Verified single dwelling with second dwelling extension potential under SR1.',
        lat: '-33.9249',
        lng: '18.4241',
      },
    ],
  });

  it('ranks DMS 2015 zoning clauses and MPBL Section 99 clauses accurately under 150ms', async () => {
    const res = await retrieveBylawsAndNotes(
      {
        query: 'MPBL Section 99 desirability rezoning SR1 to GR2 height and setback departure',
        zoningCodes: ['SR1', 'GR2'],
        sectionRef: 'Section 99',
        erfNumber: '1042',
      },
      { uid: 'user-a1', tenantId: 'tenant-alpha', isSuperAdmin: false },
      { firestoreDb: mockDb, checkSqlActive: async () => false }
    );

    assert.equal(res.backend, 'firestore-fallback');
    assert.ok(res.latencyMs < 150, `expected latency < 150ms, got ${res.latencyMs}ms`);
    assert.ok(res.clauses.some((c) => c.instrument === 'MPBL 2015' && c.sectionNumber.includes('99')));
    assert.ok(res.clauses.some((c) => c.instrument === 'DMS 2015' && (c.zoningTags.includes('SR1') || c.zoningTags.includes('GR2'))));
    assert.ok(res.workspaceRecords.length >= 2);
    assert.ok(res.groundingText.includes('VERIFIED STATUTORY CLAUSE EXCERPTS'));
    assert.ok(res.groundingText.includes('TENANT WORKSPACE NOTES & OBSERVATIONS'));
  });

  it('enforces strict tenant and RequesterScope isolation across Firestore fallback', async () => {
    const res = await searchWorkspaceRecords(
      { query: 'setback Erf 1042', propertyId: '1042' },
      mockDb,
      { uid: 'user-a1', tenantId: 'tenant-alpha', isSuperAdmin: false }
    );

    assert.equal(res.backend, 'firestore-fallback');
    assert.ok(res.records.length > 0);
    for (const rec of res.records) {
      assert.equal(rec.tenantId, 'tenant-alpha');
      assert.equal(rec.userUid, 'user-a1');
      assert.notEqual(rec.id, 'note-other-tenant');
      assert.notEqual(rec.id, 'note-other-user-same-tenant');
    }

    // Tenant B sees zero Tenant A records
    const betaRes = await searchWorkspaceRecords(
      { query: 'setback Erf 1042', propertyId: '1042' },
      mockDb,
      { uid: 'user-b1', tenantId: 'tenant-beta', isSuperAdmin: false }
    );
    assert.equal(betaRes.records.length, 1);
    assert.equal(betaRes.records[0].id, 'note-other-tenant');
  });

  it('filters spatial observations by radiusMeters and rejects Null Island [0, 0]', async () => {
    const nearRes = await retrieveBylawsAndNotes(
      {
        query: 'boundary wall',
        center: [18.4241, -33.9249],
        radiusMeters: 500,
        includeBylaws: false,
      },
      { uid: 'user-a1', tenantId: 'tenant-alpha', isSuperAdmin: false },
      { firestoreDb: mockDb, checkSqlActive: async () => false }
    );

    assert.ok(nearRes.workspaceRecords.some((r) => r.id === 'obs-near'));
    assert.ok(!nearRes.workspaceRecords.some((r) => r.id === 'obs-far'));

    await assert.rejects(
      () =>
        retrieveBylawsAndNotes(
          { query: 'boundary wall', center: [0, 0], radiusMeters: 500 },
          { uid: 'user-a1', tenantId: 'tenant-alpha', isSuperAdmin: false },
          { firestoreDb: mockDb, checkSqlActive: async () => false }
        ),
      /Null-Island/
    );
  });

  it('strips all SCRUB_KEYS PII fields from retrieved workspace records', () => {
    const scrubbed = scrubWorkspaceRecordForLlm({
      id: 'note-1',
      recordType: 'property_note',
      propertyId: '1042',
      tenantId: 'tenant-alpha',
      userUid: 'user-a1',
      title: 'Note title',
      excerpt: 'Safe planning excerpt',
      score: 1.0,
      owner: 'Jane Doe',
      ownerName: 'Jane Doe',
      ownerType: 'individual',
      ownershipCategory: 'private',
      idNumber: '8001015009087',
      owner_id: 'own-1',
      owner_email: 'jane@example.com',
      titleDeedNumber: 'T9999/2021',
      bondAmount: 1000000,
      marketValue: 5000000,
      purchasePrice: 4500000,
      userEmail: 'planner@alpha.co.za',
    }) as unknown as Record<string, unknown>;

    for (const key of SCRUB_KEYS) {
      assert.equal(key in scrubbed, false, `SCRUB_KEY "${key}" must not survive scrubbing`);
    }
    assert.equal('userEmail' in scrubbed, false);
  });

  it('rankClausesInMemory supports exact section and zoning filters', () => {
    const hits = rankClausesInMemory({
      query: 'GB1 commercial height and floor factor',
      zoningCodes: ['GB1'],
      limit: 3,
    });
    assert.ok(hits.length > 0);
    assert.equal(hits[0].clauseCode, 'DMS-2015-GB1-7-ITEM60');
  });
});

describe('Agent-core bylaw_rag_search registration, purity, planner, and streaming', () => {
  it('registers bylaw_rag_search in REGISTERED_TOOL_NAMES and passes drift guards', () => {
    assert.ok(REGISTERED_TOOL_NAMES.has('bylaw_rag_search'));
    const registry = createDefaultRegistry({
      fetch: (async () => new Response('{}')) as unknown as typeof fetch,
      now: () => new Date(),
      newId: () => 'test-id',
    });
    const tool = registry.find((t) => t.name === 'bylaw_rag_search');
    assert.ok(tool);
    assert.deepEqual(tool.egress, []);
    assert.equal(tool.costEstimateCent, 0);
  });

  it('keeps src/agent-core/tools/bylawRagSearch.ts free of Express, Firebase, and SQL imports', () => {
    const src = fs.readFileSync(
      path.join(rootDir, 'src/agent-core/tools/bylawRagSearch.ts'),
      'utf8'
    );
    assert.doesNotMatch(src, /from\s+['"](express|firebase|firebase-admin|pg|drizzle-orm)/);
  });

  it('routes bylaw and parcel note queries to bylaw_rag_search without breaking existing intents', () => {
    assert.equal(classifyIntent('What are the DMS 2015 height rules for SR1?'), 'bylaw_rag_inquiry');
    assert.equal(classifyIntent('Show MPBL Section 99 departure criteria'), 'bylaw_rag_inquiry');
    assert.equal(classifyIntent('Check prior notes for Erf 1042'), 'bylaw_rag_inquiry');

    // Existing intents remain intact
    assert.equal(classifyIntent('Check heritage HPOZ status for house built in 1920'), 'heritage_status');
    assert.equal(classifyIntent('Check flood risk and coastal setback'), 'flood_risk_check');
    assert.equal(classifyIntent('Run full due diligence on Erf 1042'), 'parcel_due_diligence');

    const planned = plan({ query: 'DMS 2015 height rules for GR2 and Section 99 criteria on Erf 1042' });
    assert.equal(planned.intent, 'bylaw_rag_inquiry');
    assert.equal(planned.steps[0].toolName, 'bylaw_rag_search');
    assert.deepEqual(planned.steps[0].input.zoningCodes, ['GR2']);
    assert.equal(planned.steps[0].input.erfNumber, '1042');
    assert.equal(planned.steps[1].toolName, 'evidence_compile');
  });

  it('emits EvidenceItem citations in AgentEngine.run and POST /api/agent/stream', async () => {
    const ragCallback = async (input: any, ctx: any) => {
      const res = await retrieveBylawsAndNotes(
        input,
        { uid: ctx.userId, tenantId: ctx.tenantId, isSuperAdmin: false },
        { checkSqlActive: async () => false }
      );
      return {
        clauses: res.clauses,
        workspaceRecords: res.workspaceRecords,
        backend: res.backend,
        latencyMs: res.latencyMs,
      };
    };

    const engine = createEngine({
      fetch: (async () => new Response('{}')) as unknown as typeof fetch,
      now: () => new Date('2026-12-29T00:00:00.000Z'),
      newId: () => 'rag-run-1',
      bylawRagSearch: ragCallback,
    });

    const run = await engine.run(
      { query: 'What are the MPBL Section 99 departure criteria for SR1?' },
      {
        userId: 'user-a1',
        tenantId: 'tenant-alpha',
        sessionId: 'sess-1',
        traceId: 'trace-1',
        budgetRemainingCent: 100,
      }
    );

    assert.equal(run.converged, true);
    assert.ok(run.evidence.length > 0);
    assert.ok(run.evidence.some((e) => e.toolName === 'bylaw_rag_search' && e.tier === 1));
    assert.match(run.answer, /MPBL 2015|DMS 2015/);

    // Verify SSE streaming endpoint emits evidence_captured from bylaw_rag_search
    const app = express();
    app.use(express.json());
    const handlers = createAgentStreamHandlers({
      createEngine,
      bylawRagSearch: ragCallback,
    });
    app.post(
      '/api/agent/stream',
      (req, _res, next) => {
        (req as any).auth = {
          decodedToken: { uid: 'user-a1', tenantId: 'tenant-alpha' },
          identity: { uid: 'user-a1', tenantId: 'tenant-alpha', role: 'standard_user' },
        };
        next();
      },
      handlers.streamHandler
    );

    const server = await new Promise<Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const addr = server.address();
    if (!addr || typeof addr === 'string') throw new Error('no port');
    try {
      const resp = await fetch(`http://127.0.0.1:${addr.port}/api/agent/stream`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ query: 'MPBL Section 99 criteria for GR2' }),
      });
      assert.equal(resp.status, 200);
      const sseBody = await resp.text();
      assert.match(sseBody, /event: evidence_captured/);
      assert.match(sseBody, /bylaw_rag_search/);
      assert.match(sseBody, /event: done/);
    } finally {
      server.close();
    }
  });
});

describe('Gemini route grounding, PII scrubbing, and RezoningWizard contract', () => {
  it('attaches verified statutory excerpts and scrubbed tenant notes to ai.models.generateContent with zero SCRUB_KEYS leakage', async () => {
    const originalKey = process.env.GEMINI_API_KEY;
    process.env.GEMINI_API_KEY = 'test-offline-gemini-key';

    let capturedContents = '';
    const mockDb = createMockFirestore({
      property_notes: [
        {
          id: 'note-alpha',
          propertyId: '1042',
          tenantId: 'tenant-alpha',
          userUid: 'user-a1',
          title: 'Pre-application consultation',
          content: 'District planner confirmed GR2 densification aligns with MSDF corridor.',
          isArchived: false,
          owner: 'PII_LEAK_OWNER_NAME',
          idNumber: 'PII_LEAK_ID_880101',
          titleDeedNumber: 'PII_LEAK_DEED_T444',
          owner_email: 'pii_leak@example.com',
        },
        {
          id: 'note-beta',
          propertyId: '1042',
          tenantId: 'tenant-beta',
          userUid: 'user-b1',
          title: 'Cross-tenant secret',
          content: 'CROSS_TENANT_LEAK_SENTINEL',
          isArchived: false,
        },
      ],
      field_observations: [],
      field_inspections: [],
    });

    const app = express();
    app.use(express.json());
    app.post(
      '/api/gemini',
      createGeminiHandler({
        adminAuth: {
          verifyIdToken: async () => ({
            uid: 'user-a1',
            tenantId: 'tenant-alpha',
            role: 'standard_user',
          }),
        } as any,
        getDb: () => mockDb as any,
        createAiClient: async () => ({
          models: {
            generateContent: async (args) => {
              capturedContents = String(args.contents ?? '');
              return { text: 'Grounded statutory planning motivation referencing MPBL Section 99.' };
            },
          },
        }),
      })
    );

    const server = await new Promise<Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const addr = server.address();
    if (!addr || typeof addr === 'string') throw new Error('no port');

    try {
      const resp = await fetch(`http://127.0.0.1:${addr.port}/api/gemini`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: 'Bearer valid-alpha-token',
        },
        body: JSON.stringify({
          action: 'insights',
          payload: {
            prompt: 'Draft rezoning motivation for Erf 1042 from SR1 to GR2.',
            owner: 'PII_LEAK_TOP_LEVEL_OWNER',
            ragContext: {
              enabled: true,
              erfNumber: '1042',
              suburb: 'Sea Point',
              currentZoning: 'SR1',
              proposedZoning: 'GR2',
              sectionRef: 'Section 99',
              ownerName: 'PII_LEAK_RAG_OWNER',
            },
          },
        }),
      });

      assert.equal(resp.status, 200);
      const body = await resp.json();
      assert.match(body.text, /MPBL Section 99/);
      assert.ok(Array.isArray(body.groundingCitations) && body.groundingCitations.length > 0);

      // Grounded statutory clauses + tenant note reached Gemini
      assert.match(capturedContents, /MPBL 2015 Section 99/);
      assert.match(capturedContents, /District planner confirmed GR2 densification/);

      // Zero cross-tenant leakage and zero PII leakage
      assert.doesNotMatch(capturedContents, /CROSS_TENANT_LEAK_SENTINEL/);
      assert.doesNotMatch(capturedContents, /PII_LEAK_/);
    } finally {
      server.close();
      if (originalKey === undefined) delete process.env.GEMINI_API_KEY;
      else process.env.GEMINI_API_KEY = originalKey;
    }
  });

  it('RezoningWizard passes parcel/zoning ragContext, captures citations, and preserves deterministicTemplate fallback', () => {
    const wizardSrc = fs.readFileSync(
      path.join(rootDir, 'src/pages/planning/RezoningWizard.tsx'),
      'utf8'
    );
    assert.match(wizardSrc, /geminiService\.generateText\(prompt,\s*undefined,\s*undefined,\s*\{/);
    assert.match(wizardSrc, /currentZoning:\s*state\.currentZoning/);
    assert.match(wizardSrc, /proposedZoning:\s*state\.proposedZoning/);
    assert.match(wizardSrc, /erfNumber:\s*state\.erfNumber/);
    assert.match(wizardSrc, /sectionRef:\s*'Section 99'/);
    assert.match(wizardSrc, /onGroundingCitations:/);
    assert.match(wizardSrc, /GroundingCitationsBar/);
    assert.match(wizardSrc, /aiDraftedMotivation:\s*deterministicTemplate/);
  });
});

describe('Parallel RAG execution, stored search_tsv UNION ALL SQL, and bounded Firestore fallback', () => {
  const pgDialect = new PgDialect();

  it('executes bylaw clause lookup and workspace search concurrently after a single isSqlActive check', async () => {
    let sqlChecks = 0;
    let forwardedSqlActive: boolean | undefined;
    const events: string[] = [];

    let resolveClauses!: () => void;
    let resolveWorkspace!: () => void;
    const clausesStarted = new Promise<void>((r) => {
      resolveClauses = r;
    });
    const workspaceStarted = new Promise<void>((r) => {
      resolveWorkspace = r;
    });

    const res = await retrieveBylawsAndNotes(
      {
        query: 'SR1 setback departure',
        zoningCodes: ['SR1'],
        erfNumber: '1042',
        limit: 5,
      },
      { uid: 'user-a1', tenantId: 'tenant-alpha', isSuperAdmin: false },
      {
        checkSqlActive: async () => {
          sqlChecks += 1;
          return true;
        },
        queryClauses: async () => {
          events.push('clauses:start');
          resolveClauses();
          // Wait until workspace search has also started to prove concurrent execution
          await workspaceStarted;
          events.push('clauses:end');
          return [
            {
              clauseCode: 'DMS-2015-SR1-ITEM21',
              instrument: 'DMS 2015',
              sectionNumber: 'Item 21',
              title: 'SR1 building lines',
              zoningTags: ['SR1'],
              excerpt: 'Common boundary setback 3.0m.',
              sourceUrl: 'https://example.test/dms',
              score: 1.5,
            },
          ];
        },
        searchWorkspace: async (params) => {
          forwardedSqlActive = params.sqlActive;
          events.push('workspace:start');
          resolveWorkspace();
          // Wait until bylaw query has also started to prove concurrent execution
          await clausesStarted;
          events.push('workspace:end');
          return {
            backend: 'postgres',
            records: [
              {
                id: 'note-1',
                recordType: 'property_note',
                propertyId: '1042',
                tenantId: 'tenant-alpha',
                userUid: 'user-a1',
                title: 'Setback memo',
                excerpt: 'Confirmed 3m boundary setback.',
                score: 0.9,
              },
            ],
          };
        },
      }
    );

    assert.equal(sqlChecks, 1, 'checkSqlActive should be invoked exactly once');
    assert.equal(forwardedSqlActive, true, 'resolved sqlActive flag should be forwarded to searchWorkspace');
    assert.equal(res.backend, 'postgres');
    assert.equal(res.clauses.length, 1);
    assert.equal(res.workspaceRecords.length, 1);
    // Both start events must occur before either end event
    assert.ok(events.indexOf('clauses:start') < events.indexOf('workspace:end'));
    assert.ok(events.indexOf('workspace:start') < events.indexOf('clauses:end'));
  });

  it('uses stored pn.search_tsv, fo.search_tsv, and fi.search_tsv in a single UNION ALL query with zero inline to_tsvector calls', async () => {
    const opsSource = fs.readFileSync(path.join(rootDir, 'src/db/operations.ts'), 'utf8');
    const executableOpsSource = opsSource
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/\/\/.*$/gm, '');
    assert.doesNotMatch(
      executableOpsSource,
      /\bto_tsvector\s*\(/i,
      'src/db/operations.ts must not recompute to_tsvector inline'
    );

    const executedQueries: Array<{ sql: string; params: unknown[] }> = [];
    const mockSqlDb = {
      async transaction<T>(fn: (tx: WorkspaceSearchSqlTx) => Promise<T>): Promise<T> {
        return fn({
          async execute(query) {
            const compiled = pgDialect.sqlToQuery(query);
            executedQueries.push(compiled);
            if (/set_config/i.test(compiled.sql)) {
              return { rows: [] };
            }
            return {
              rows: [
                {
                  id: '101',
                  recordType: 'property_note',
                  propertyId: '1042',
                  tenantId: 'tenant-alpha',
                  userUid: 'user-a1',
                  title: 'Setback review',
                  excerpt: 'North boundary setback review.',
                  riskRating: null,
                  observedLandUse: null,
                  buildingCondition: null,
                  lat: null,
                  lng: null,
                  distanceMeters: null,
                  score: 0.92,
                  createdAt: '2026-12-01T10:00:00.000Z',
                },
                {
                  id: '202',
                  recordType: 'field_observation',
                  propertyId: '1042',
                  tenantId: 'tenant-alpha',
                  userUid: 'user-a1',
                  title: null,
                  excerpt: 'Boundary wall exceeds 2.1m.',
                  riskRating: 'medium',
                  observedLandUse: null,
                  buildingCondition: null,
                  lat: '-33.9250',
                  lng: '18.4242',
                  distanceMeters: null,
                  score: 0.85,
                  createdAt: '2026-12-02T10:00:00.000Z',
                },
                {
                  id: 'insp-303',
                  recordType: 'field_inspection',
                  propertyId: '1042',
                  tenantId: 'tenant-alpha',
                  userUid: 'user-a1',
                  title: null,
                  excerpt: 'Single dwelling verified.',
                  riskRating: null,
                  observedLandUse: 'single_residential',
                  buildingCondition: 'good',
                  lat: '-33.9249',
                  lng: '18.4241',
                  distanceMeters: null,
                  score: 0.78,
                  createdAt: '2026-12-03T10:00:00.000Z',
                },
              ],
            };
          },
        });
      },
    };

    let sqlCheckCalled = 0;
    const result = await searchWorkspaceRecords(
      {
        query: 'boundary setback',
        limit: 6,
        sqlActive: true,
      },
      null,
      { uid: 'user-a1', tenantId: 'tenant-alpha', isSuperAdmin: false },
      {
        checkSqlActive: async () => {
          sqlCheckCalled += 1;
          return true;
        },
        sqlDb: mockSqlDb,
      }
    );

    assert.equal(sqlCheckCalled, 0, 'must not re-check isSqlActive when sqlActive is provided');
    assert.equal(result.backend, 'postgres');
    assert.equal(result.records.length, 3);
    assert.deepEqual(
      result.records.map((r) => r.recordType),
      ['property_note', 'field_observation', 'field_inspection']
    );

    // Exactly 2 statements inside the transaction: set_config + 1 combined UNION ALL query
    assert.equal(executedQueries.length, 2);
    assert.match(executedQueries[0].sql, /set_config\('app\.tenant_id'/i);

    const unionSql = executedQueries[1].sql;
    assert.equal((unionSql.match(/\bUNION ALL\b/gi) ?? []).length, 2, 'must combine 3 tables with 2 UNION ALLs');
    assert.match(unionSql, /\bpn\.search_tsv\b/);
    assert.match(unionSql, /\bfo\.search_tsv\b/);
    assert.match(unionSql, /\bfi\.search_tsv\b/);
    assert.match(unionSql, /pn\.search_tsv @@ websearch_to_tsquery/);
    assert.match(unionSql, /fo\.search_tsv @@ websearch_to_tsquery/);
    assert.match(unionSql, /fi\.search_tsv @@ websearch_to_tsquery/);
    assert.doesNotMatch(unionSql, /\bto_tsvector\b/i);
    assert.doesNotMatch(unionSql, /\blower\(pn\.property_id\)/i);
    assert.doesNotMatch(unionSql, /\blower\(fo\.property_id\)/i);
    assert.doesNotMatch(unionSql, /\blower\(fi\.parcel_id\)/i);
    // Unused predicates must be omitted
    assert.doesNotMatch(unionSql, /\bST_DWithin\b/i);
    assert.doesNotMatch(unionSql, /\bST_Distance\b/i);
    assert.doesNotMatch(unionSql, /\bpn\.property_id\s*=/i);
    assert.doesNotMatch(unionSql, /\bfi\.parcel_id\s*=/i);
    // Tenant and owner filters must be direct (no catch-all OR)
    assert.match(unionSql, /\bpn\.tenant_id\s*=/i);
    assert.match(unionSql, /\bu\.uid\s*=/i);
    assert.match(unionSql, /\bfi\.surveyor_user_id\s*=/i);
  });

  it('builds conditional SQL predicates for exact propertyId, spatial radius, empty query, and super_admin', async () => {
    const runAndCaptureSql = async (
      params: Parameters<typeof searchWorkspaceRecords>[0],
      scope: Parameters<typeof searchWorkspaceRecords>[2]
    ): Promise<string> => {
      let captured = '';
      await searchWorkspaceRecords(
        { ...params, sqlActive: true },
        null,
        scope,
        {
          sqlDb: {
            async transaction(fn) {
              return fn({
                async execute(query) {
                  const compiled = pgDialect.sqlToQuery(query);
                  if (!/set_config/i.test(compiled.sql)) {
                    captured = compiled.sql;
                  }
                  return { rows: [] };
                },
              });
            },
          },
        }
      );
      return captured;
    };

    // 1. PropertyId + spatial filter + empty query
    const propSpatialSql = await runAndCaptureSql(
      { query: '', propertyId: '1042', center: [18.4241, -33.9249], radiusMeters: 500, limit: 5 },
      { uid: 'user-a1', tenantId: 'tenant-alpha', isSuperAdmin: false }
    );
    assert.match(propSpatialSql, /\bpn\.property_id\s*=/);
    assert.match(propSpatialSql, /\bfo\.property_id\s*=/);
    assert.match(propSpatialSql, /\bfi\.parcel_id\s*=/);
    assert.match(propSpatialSql, /\bST_DWithin\b/);
    assert.match(propSpatialSql, /\bST_Distance\b/);
    assert.doesNotMatch(propSpatialSql, /\bwebsearch_to_tsquery\b/);
    assert.doesNotMatch(propSpatialSql, /\blower\(pn\.property_id\)/i);

    // 2. super_admin omits tenant_id and owner filters
    const superAdminSql = await runAndCaptureSql(
      { query: 'rezoning', limit: 5 },
      { uid: 'admin-1', isSuperAdmin: true }
    );
    assert.doesNotMatch(superAdminSql, /\bpn\.tenant_id\s*=/i);
    assert.doesNotMatch(superAdminSql, /\bu\.uid\s*=/i);
    assert.match(superAdminSql, /\bpn\.search_tsv @@ websearch_to_tsquery/);
  });

  it('bounds Firestore fallback with .select(), .limit(), strict tenant/owner filters, and super_admin cap', async () => {
    type RecordedQuery = {
      collection: string;
      wheres: Array<{ field: string; op: string; value: unknown }>;
      selectedFields: string[];
      limitValue: number | null;
      docsRead: number;
    };

    const makeInstrumentedFirestore = (
      collections: Record<string, Array<Record<string, unknown>>>
    ) => {
      const queries: RecordedQuery[] = [];
      const db = {
        collection(name: string) {
          const docs = collections[name] ?? [];
          const record: RecordedQuery = {
            collection: name,
            wheres: [],
            selectedFields: [],
            limitValue: null,
            docsRead: 0,
          };
          queries.push(record);
          const q = {
            where(field: string, op: string, value: unknown) {
              record.wheres.push({ field, op, value });
              return q;
            },
            select(...fields: string[]) {
              record.selectedFields.push(...fields);
              return q;
            },
            limit(n: number) {
              record.limitValue = n;
              return q;
            },
            async get() {
              let matched = docs.filter((d) =>
                record.wheres.every((w) => d[w.field] === w.value)
              );
              if (record.limitValue !== null) {
                matched = matched.slice(0, record.limitValue);
              }
              record.docsRead = matched.length;
              return {
                forEach(cb: (doc: { id: string; data: () => Record<string, unknown> }) => void) {
                  for (const row of matched) {
                    const projected: Record<string, unknown> =
                      record.selectedFields.length > 0
                        ? Object.fromEntries(
                            record.selectedFields
                              .filter((f) => f in row)
                              .map((f) => [f, row[f]])
                          )
                        : { ...row };
                    cb({ id: String(row.id ?? ''), data: () => projected });
                  }
                },
              };
            },
          };
          return q;
        },
      };
      return { db, queries };
    };

    // Seed 250 docs per collection across multiple tenants to verify hard limits
    const seededNotes = Array.from({ length: 250 }, (_, i) => ({
      id: `note-${i}`,
      propertyId: i === 0 ? '1042' : `erf-${i}`,
      tenantId: i % 2 === 0 ? 'tenant-alpha' : 'tenant-beta',
      userUid: i % 2 === 0 ? 'user-a1' : 'user-b1',
      title: i === 0 ? 'SR1 setback departure note' : `Routine note ${i}`,
      content: i === 0 ? 'Setback departure discussed on Erf 1042' : `General site log ${i}`,
      isArchived: false,
      owner: 'PII_OWNER_SHOULD_NOT_BE_PROJECTED',
      idNumber: '9001015009087',
    }));

    // Case 1: Standard user with propertyId + tenantId -> must filter by BOTH and apply .select() + .limit()
    const standardHarness = makeInstrumentedFirestore({
      property_notes: seededNotes,
      field_observations: [],
      field_inspections: [],
    });
    const stdRes = await searchWorkspaceRecords(
      { query: 'setback departure', propertyId: '1042', limit: 6, sqlActive: false },
      standardHarness.db,
      { uid: 'user-a1', tenantId: 'tenant-alpha', isSuperAdmin: false }
    );
    assert.equal(stdRes.backend, 'firestore-fallback');
    assert.equal(stdRes.records.length, 1);
    assert.equal(stdRes.records[0].id, 'note-0');
    assert.equal('owner' in stdRes.records[0], false, 'unprojected PII field must not be fetched');

    assert.equal(standardHarness.queries.length, 3);
    const expectedCap = computeFirestoreFallbackLimit(6);
    for (const q of standardHarness.queries) {
      assert.equal(q.limitValue, expectedCap, `${q.collection} must enforce .limit(${expectedCap})`);
      assert.ok(q.selectedFields.length > 0, `${q.collection} must apply .select(...) projection`);
      assert.ok(
        q.wheres.some((w) => w.field === 'tenantId' && w.value === 'tenant-alpha'),
        `${q.collection} must enforce tenantId filter even when propertyId is set`
      );
    }

    // Case 2: Standard user without tenantId -> must filter by owner field (userUid / surveyorUserId)
    const ownerHarness = makeInstrumentedFirestore({
      property_notes: seededNotes,
      field_observations: [],
      field_inspections: [],
    });
    await searchWorkspaceRecords(
      { query: 'setback', limit: 6, sqlActive: false },
      ownerHarness.db,
      { uid: 'user-a1', isSuperAdmin: false }
    );
    const notesOwnerQuery = ownerHarness.queries.find((q) => q.collection === 'property_notes')!;
    const inspOwnerQuery = ownerHarness.queries.find((q) => q.collection === 'field_inspections')!;
    assert.ok(notesOwnerQuery.wheres.some((w) => w.field === 'userUid' && w.value === 'user-a1'));
    assert.ok(inspOwnerQuery.wheres.some((w) => w.field === 'surveyorUserId' && w.value === 'user-a1'));

    // Case 3: super_admin without propertyId -> still enforces hard document cap <= FIRESTORE_FALLBACK_MAX_DOCS_PER_COLLECTION
    const adminHarness = makeInstrumentedFirestore({
      property_notes: seededNotes,
      field_observations: [],
      field_inspections: [],
    });
    await searchWorkspaceRecords(
      { query: 'setback', limit: 25, sqlActive: false },
      adminHarness.db,
      { uid: 'admin-1', isSuperAdmin: true }
    );
    const adminNotesQuery = adminHarness.queries.find((q) => q.collection === 'property_notes')!;
    assert.equal(adminNotesQuery.limitValue, FIRESTORE_FALLBACK_MAX_DOCS_PER_COLLECTION);
    assert.ok(
      adminNotesQuery.docsRead <= FIRESTORE_FALLBACK_MAX_DOCS_PER_COLLECTION,
      `super_admin must not read more than ${FIRESTORE_FALLBACK_MAX_DOCS_PER_COLLECTION} docs per collection`
    );

    // Case 4: fail-closed when non-super-admin lacks uid
    const anonRes = await searchWorkspaceRecords(
      { query: 'setback', sqlActive: false },
      adminHarness.db,
      { uid: '', tenantId: 'tenant-alpha', isSuperAdmin: false }
    );
    assert.deepEqual(anonRes.records, []);
  });
});

describe('Lexical RAG migration & seed runner, pg_trgm fallback, and search_tsv GIN queries', () => {
  const pgDialect = new PgDialect();

  it('runLexicalRagMigrationAndSeed runs twice idempotently and upserts all 18 clauses without duplicates', async () => {
    const executedSql: string[] = [];
    const upsertedClauseKeys = new Map<string, number>();

    const executeSql = async (query: any) => {
      const compiled = pgDialect.sqlToQuery(query);
      executedSql.push(compiled.sql);
      if (/INSERT INTO rag\.bylaw_clauses/i.test(compiled.sql)) {
        const clauseKey = String(compiled.params[0] ?? '');
        upsertedClauseKeys.set(clauseKey, (upsertedClauseKeys.get(clauseKey) ?? 0) + 1);
      }
      return { rows: [] };
    };

    const first = await runLexicalRagMigrationAndSeed({
      checkSqlActive: async () => true,
      executeSql,
    });
    const second = await runLexicalRagMigrationAndSeed({
      checkSqlActive: async () => true,
      executeSql,
    });

    assert.equal(first.migrated, true);
    assert.equal(first.skipped, false);
    assert.equal(first.seeded, BYLAW_CLAUSES_CORPUS.length);
    assert.equal(second.migrated, true);
    assert.equal(second.skipped, false);
    assert.equal(second.seeded, BYLAW_CLAUSES_CORPUS.length);
    assert.ok(BYLAW_CLAUSES_CORPUS.length >= 17, 'corpus must contain statutory clauses');
    assert.equal(
      upsertedClauseKeys.size,
      BYLAW_CLAUSES_CORPUS.length,
      'all unique clause keys must be upserted without duplicates'
    );
    for (const [key, count] of upsertedClauseKeys.entries()) {
      assert.equal(count, 2, `clause ${key} must be upserted idempotently across both runs`);
    }
    assert.ok(
      executedSql.some((s) => /CREATE TABLE IF NOT EXISTS rag\.bylaw_clauses/i.test(s)),
      'migration SQL must be executed'
    );
    assert.ok(
      executedSql.some((s) => /ON CONFLICT \(clause_key\) DO UPDATE SET/i.test(s)),
      'seed SQL must use ON CONFLICT upsert'
    );
  });

  it('queryClausesFromPostgres runs pg_trgm similarity fallback when installed and falls back safely when absent', async () => {
    resetPgTrgmCacheForTests();
    const trgmQueries: string[] = [];

    const withTrgmResults = await queryClausesFromPostgres(
      { query: 'rezonng depature secton 99', limit: 4 },
      {
        hasPgTrgm: async () => true,
        executeSql: async (query) => {
          const compiled = pgDialect.sqlToQuery(query);
          trgmQueries.push(compiled.sql);
          if (/similarity\(/i.test(compiled.sql)) {
            return {
              rows: [
                {
                  clauseCode: 'MPBL-2015-S99-1',
                  instrument: 'MPBL 2015',
                  sectionNumber: 'Section 99(1)',
                  title: 'Minimum Threshold Requirements for Decision-Making',
                  zoningTags: ['SR1', 'GR2'],
                  excerpt: 'Section 99(1) minimum threshold requirements.',
                  sourceUrl: 'https://www.capetown.gov.za/',
                  score: 0.42,
                },
              ],
            };
          }
          // Primary FTS returns 0 rows for misspelled query
          return { rows: [] };
        },
      }
    );

    assert.ok(Array.isArray(withTrgmResults) && withTrgmResults.length === 1);
    assert.equal(withTrgmResults[0].clauseCode, 'MPBL-2015-S99-1');
    assert.ok(
      trgmQueries.some((s) => /similarity\(/i.test(s) && /word_similarity\(/i.test(s) && /bc\.title % /i.test(s)),
      'must run pg_trgm similarity query using GIN-indexed % / <% operators when pg_trgm is installed'
    );

    // When pg_trgm is absent, must NOT invoke similarity() and must return [] (not null) if table is seeded
    resetPgTrgmCacheForTests();
    const withoutTrgmQueries: string[] = [];
    const withoutTrgmResults = await queryClausesFromPostgres(
      { query: 'rezonng depature', limit: 4 },
      {
        hasPgTrgm: async () => false,
        executeSql: async (query) => {
          const compiled = pgDialect.sqlToQuery(query);
          withoutTrgmQueries.push(compiled.sql);
          if (/SELECT 1 AS has_rows FROM rag\.bylaw_clauses/i.test(compiled.sql)) {
            return { rows: [{ has_rows: 1 }] };
          }
          return { rows: [] };
        },
      }
    );

    assert.deepEqual(withoutTrgmResults, []);
    assert.equal(
      withoutTrgmQueries.some((s) => /similarity\(/i.test(s)),
      false,
      'must never execute pg_trgm functions when pg_trgm is absent'
    );
  });

  it('searchWorkspaceRecords uses stored search_tsv columns and keeps app.tenant_id RLS active', async () => {
    resetWorkspaceSearchTsvCacheForTests();
    const capturedQueries: Array<{ sql: string; params: unknown[] }> = [];

    const res = await searchWorkspaceRecords(
      { query: 'heritage setback', limit: 5 },
      null,
      { uid: 'user-a1', tenantId: 'tenant-alpha', isSuperAdmin: false },
      {
        checkSqlActive: async () => true,
        searchTsvSupport: {
          property_notes: true,
          field_observations: true,
          field_inspections: true,
        },
        runTransaction: async (fn) => {
          return fn({
            execute: async (query: any) => {
              const compiled = pgDialect.sqlToQuery(query);
              capturedQueries.push({ sql: compiled.sql, params: compiled.params });
              if (/FROM public\.property_notes/i.test(compiled.sql)) {
                return {
                  rows: [
                    {
                      id: 'note-1',
                      propertyId: '1042',
                      tenantId: 'tenant-alpha',
                      userUid: 'user-a1',
                      title: 'Heritage note',
                      excerpt: 'Setback review',
                      score: 0.75,
                      createdAt: '2026-12-30T10:00:00Z',
                    },
                  ],
                };
              }
              return { rows: [] };
            },
          });
        },
      }
    );

    assert.equal(res.backend, 'postgres');
    assert.equal(res.records.length, 1);

    const rlsQuery = capturedQueries.find((q) => /set_config\('app\.tenant_id'/i.test(q.sql));
    assert.ok(rlsQuery, 'must bind app.tenant_id RLS setting inside transaction');
    assert.ok(rlsQuery.params.includes('tenant-alpha'));

    const pnQuery = capturedQueries.find((q) => /FROM public\.property_notes/i.test(q.sql));
    const foQuery = capturedQueries.find((q) => /FROM public\.field_observations/i.test(q.sql));
    const fiQuery = capturedQueries.find((q) => /FROM public\.field_inspections/i.test(q.sql));

    assert.ok(pnQuery && /pn\.search_tsv @@ websearch_to_tsquery/i.test(pnQuery.sql));
    assert.ok(foQuery && /fo\.search_tsv @@ websearch_to_tsquery/i.test(foQuery.sql));
    assert.ok(fiQuery && /fi\.search_tsv @@ websearch_to_tsquery/i.test(fiQuery.sql));

    assert.equal(/to_tsvector/i.test(pnQuery.sql), false, 'property_notes must not recompute to_tsvector inline when search_tsv exists');
    assert.equal(/to_tsvector/i.test(foQuery.sql), false, 'field_observations must not recompute to_tsvector inline when search_tsv exists');
    assert.equal(/to_tsvector/i.test(fiQuery.sql), false, 'field_inspections must not recompute to_tsvector inline when search_tsv exists');
  });
});
