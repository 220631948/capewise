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
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import type { Server } from 'node:http';
import {
  retrieveBylawsAndNotes,
  rankClausesInMemory,
  queryClausesFromPostgres,
  formatGroundingExcerpts,
  seedBylawClausesToSql,
  KNOWN_ZONING_RE,
  scrubWorkspaceRecordForLlm,
  resetPgTrgmCacheForTests,
  type RankedBylawClause,
} from './lexicalRagService.ts';
import { BYLAW_CLAUSES_CORPUS } from '../../data/bylawClausesCorpus.ts';
import {
  searchWorkspaceRecords,
  resetWorkspaceSearchTsvCacheForTests,
} from '../../db/operations.ts';
import { runLexicalRagMigrationAndSeed } from '../../../scripts/seed-lexical-rag.ts';
import { PgDialect } from 'drizzle-orm/pg-core';
import {
  createEngine,
  REGISTERED_TOOL_NAMES,
  createDefaultRegistry,
  createBylawRagSearchTool,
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

  it('creates rag.bylaw_clauses with generated tsvector GIN index, zoning_tags, and provenance columns without 2015-07-01 default', () => {
    assert.match(upSql, /CREATE SCHEMA IF NOT EXISTS rag/i);
    assert.match(upSql, /CREATE TABLE IF NOT EXISTS rag\.bylaw_clauses/i);
    assert.match(upSql, /zoning_tags\s+TEXT\[\]/i);
    assert.match(upSql, /section_number\s+TEXT\s+NOT NULL/i);
    assert.match(upSql, /effective_date\s+DATE\s+NOT NULL,/i);
    assert.doesNotMatch(upSql, /effective_date\s+DATE\s+NOT NULL\s+DEFAULT\s+DATE\s+'2015-07-01'/i);
    assert.match(upSql, /amendment_source\s+TEXT\s+NOT NULL/i);
    assert.match(upSql, /verification_status\s+TEXT\s+NOT NULL/i);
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

describe('Curated bylaw corpus accuracy, amendment metadata, and confidence gating', () => {
  it('corrects CO1/CO2 to Items 46-49 and maps Item 50 and LB1 to DMS Chapter 7 without returning CO1/CO2', () => {
    const coClause = BYLAW_CLAUSES_CORPUS.find((c) => c.clauseCode === 'DMS-2015-CO1-2-ITEM46');
    assert.ok(coClause);
    assert.equal(coClause.sectionNumber, 'Item 46-49');
    assert.ok(!coClause.keywords.includes('item 50'));
    assert.doesNotMatch(coClause.excerpt, /item\s*50|46-50/i);

    const item50Hits = rankClausesInMemory({ query: 'Item 50' });
    assert.ok(item50Hits.length > 0);
    assert.equal(item50Hits[0].clauseCode, 'DMS-2015-LB1-ITEM50');
    assert.ok(!item50Hits.some((c) => c.clauseCode === 'DMS-2015-CO1-2-ITEM46'));

    const lb1Hits = rankClausesInMemory({ query: 'LB1 local business development rules' });
    assert.ok(lb1Hits.some((c) => c.clauseCode === 'DMS-2015-LB1-ITEM50'));
    assert.ok(!lb1Hits.some((c) => c.clauseCode === 'DMS-2015-CO1-2-ITEM46'));
  });

  it('updates MPBL Section 99(1) to post-2019 text (effective 2020-02-03) and removes desirability as mandatory refusal', () => {
    const hits = rankClausesInMemory({ query: 'Section 99(1)', sectionRef: 'Section 99(1)' });
    assert.ok(hits.length > 0);
    const s99 = hits[0];
    assert.equal(s99.clauseCode, 'MPBL-2015-S99-1');
    assert.equal(s99.effectiveDate, '2020-02-03');
    assert.equal(s99.verificationStatus, 'verified');
    assert.match(s99.amendmentSource, /2019/);
    assert.match(s99.excerpt, /Section 99\(2\)\(d\)/);
    assert.match(s99.excerpt, /Section 99\(3\)/);
    assert.doesNotMatch(s99.excerpt, /general desirability of the proposed land use/i);
  });

  it('returns LB2, Item 53, Section 137, SSRU, and SR1 third-dwelling clauses with accurate effective dates', () => {
    const lb2Hits = rankClausesInMemory({ query: 'LB2 local neighbourhood business' });
    assert.equal(lb2Hits[0].clauseCode, 'DMS-2015-LB2-ITEM55');
    assert.equal(lb2Hits[0].effectiveDate, '2015-07-01');

    const item53Hits = rankClausesInMemory({ query: 'Item 53' });
    assert.equal(item53Hits[0].clauseCode, 'DMS-2015-LB1-ITEM53');
    assert.equal(item53Hits[0].effectiveDate, '2015-07-01');

    const s137Hits = rankClausesInMemory({ query: 'MPBL Section 137 transfer clearance' });
    assert.equal(s137Hits[0].clauseCode, 'MPBL-2015-S137');
    assert.equal(s137Hits[0].effectiveDate, '2020-02-03');

    const ssruHits = rankClausesInMemory({ query: 'SSRU small-scale rental units 2025 exemption' });
    assert.equal(ssruHits[0].clauseCode, 'DMS-2025-SSRU');
    assert.match(ssruHits[0].effectiveDate, /^2025-/);

    const sr1Clause = BYLAW_CLAUSES_CORPUS.find((c) => c.clauseCode === 'DMS-2015-SR1-ITEM21');
    assert.ok(sr1Clause);
    assert.equal(sr1Clause.effectiveDate, '2020-02-03');
  });

  it('recognizes LB1 and LB2 in KNOWN_ZONING_RE and tags universal MPBL/SPLUMA clauses with LB1 and LB2', () => {
    const matches = Array.from('Rezoning from SR1 to LB1 or LB2 corridor'.matchAll(KNOWN_ZONING_RE)).map((m) =>
      m[1].toUpperCase()
    );
    assert.deepEqual(matches, ['SR1', 'LB1', 'LB2']);

    for (const code of ['MPBL-2015-S42-AB', 'MPBL-2015-S99-1', 'MPBL-2015-S99-2', 'MPBL-2015-S99-3', 'MPBL-2015-S137', 'SPLUMA-2013-S7']) {
      const clause = BYLAW_CLAUSES_CORPUS.find((c) => c.clauseCode === code);
      assert.ok(clause, `expected clause ${code}`);
      assert.ok(clause.zoningTags.includes('LB1'), `${code} must include LB1`);
      assert.ok(clause.zoningTags.includes('LB2'), `${code} must include LB2`);
    }
  });

  it('queryClausesFromPostgres returns effectiveDate, amendmentSource, and verificationStatus with full parity', async () => {
    const mockExecute = async (queryObj: unknown) => {
      const serialized = JSON.stringify(queryObj);
      // Simulate Postgres returning rows matching the seeded corpus
      if (serialized.includes('Item 50') || serialized.includes('LB1')) {
        const c = BYLAW_CLAUSES_CORPUS.find((r) => r.clauseCode === 'DMS-2015-LB1-ITEM50')!;
        return {
          rows: [
            {
              clauseCode: c.clauseCode,
              instrument: c.instrument,
              sectionNumber: c.sectionNumber,
              title: c.title,
              zoningTags: c.zoningTags,
              excerpt: c.excerpt,
              sourceUrl: c.sourceUrl,
              effectiveDate: c.effectiveDate,
              amendmentSource: c.amendmentSource,
              verificationStatus: c.verificationStatus,
              score: 1.5,
            },
          ],
        };
      }
      if (serialized.includes('SSRU')) {
        const c = BYLAW_CLAUSES_CORPUS.find((r) => r.clauseCode === 'DMS-2025-SSRU')!;
        return {
          rows: [
            {
              clauseCode: c.clauseCode,
              instrument: c.instrument,
              sectionNumber: c.sectionNumber,
              title: c.title,
              zoningTags: c.zoningTags,
              excerpt: c.excerpt,
              sourceUrl: c.sourceUrl,
              effectiveDate: c.effectiveDate,
              amendmentSource: c.amendmentSource,
              verificationStatus: c.verificationStatus,
              score: 1.4,
            },
          ],
        };
      }
      return { rows: [] };
    };

    const pgItem50 = await queryClausesFromPostgres(
      { query: 'Item 50' },
      { executeSql: mockExecute, hasPgTrgm: async () => false }
    );
    assert.ok(pgItem50 && pgItem50.length === 1);
    assert.equal(pgItem50[0].clauseCode, 'DMS-2015-LB1-ITEM50');
    assert.equal(pgItem50[0].effectiveDate, '2015-07-01');
    assert.equal(pgItem50[0].verificationStatus, 'verified');
    assert.ok(!pgItem50.some((c) => c.clauseCode === 'DMS-2015-CO1-2-ITEM46'));

    const pgSsru = await queryClausesFromPostgres(
      { query: 'SSRU' },
      { executeSql: mockExecute, hasPgTrgm: async () => false }
    );
    assert.ok(pgSsru && pgSsru.length === 1);
    assert.equal(pgSsru[0].clauseCode, 'DMS-2025-SSRU');
    assert.match(pgSsru[0].effectiveDate, /^2025-/);
    assert.equal(pgSsru[0].verificationStatus, 'verified');
  });

  it('formatGroundingExcerpts surfaces effective dates and omits VERIFIED header for unverified or superseded clauses', () => {
    const verifiedClause: RankedBylawClause = {
      clauseCode: 'MPBL-2015-S99-1',
      instrument: 'MPBL 2015',
      sectionNumber: 'Section 99(1)',
      title: 'Minimum Threshold Requirements',
      zoningTags: ['SR1', 'LB1'],
      excerpt: 'Post-2019 minimum threshold excerpt.',
      sourceUrl: 'https://example.com',
      effectiveDate: '2020-02-03',
      amendmentSource: '2019 Amendment By-Law',
      verificationStatus: 'verified',
      score: 1.5,
    };

    const unverifiedClause: RankedBylawClause = {
      ...verifiedClause,
      clauseCode: 'DRAFT-CLAUSE-1',
      effectiveDate: '2025-11-01',
      verificationStatus: 'unverified',
    };

    const supersededClause: RankedBylawClause = {
      ...verifiedClause,
      clauseCode: 'OLD-CLAUSE-1',
      effectiveDate: '2015-07-01',
      verificationStatus: 'superseded',
    };

    const verifiedOnly = formatGroundingExcerpts([verifiedClause], []);
    assert.ok(verifiedOnly.includes('VERIFIED STATUTORY CLAUSE EXCERPTS'));
    assert.ok(verifiedOnly.includes('effective 2020-02-03'));
    assert.ok(verifiedOnly.includes('2019 Amendment By-Law'));

    const unverifiedOnly = formatGroundingExcerpts([unverifiedClause, supersededClause], []);
    assert.ok(!unverifiedOnly.includes('VERIFIED'));
    assert.ok(unverifiedOnly.includes('effective 2025-11-01'));
    assert.ok(unverifiedOnly.includes('effective 2015-07-01'));
    assert.ok(unverifiedOnly.includes('status: unverified'));
    assert.ok(unverifiedOnly.includes('status: superseded'));
  });

  it('createBylawRagSearchTool emits confidence high only for verified active clauses and downgrades unverified/superseded clauses', async () => {
    const tool = createBylawRagSearchTool({
      fetch: (async () => new Response('{}')) as unknown as typeof fetch,
      now: () => new Date('2026-12-30T00:00:00.000Z'),
      newId: () => 'id-1',
      bylawRagSearch: async () => ({
        clauses: [
          {
            clauseCode: 'MPBL-2015-S99-1',
            instrument: 'MPBL 2015',
            sectionNumber: 'Section 99(1)',
            title: 'Minimum Threshold',
            zoningTags: ['SR1'],
            excerpt: 'Active verified text.',
            sourceUrl: 'https://example.com',
            effectiveDate: '2020-02-03',
            amendmentSource: '2019 Amendment By-Law',
            verificationStatus: 'verified',
            score: 1.5,
          },
          {
            clauseCode: 'DRAFT-UNVERIFIED',
            instrument: 'DMS 2015',
            sectionNumber: 'Item 999',
            title: 'Unverified Draft',
            zoningTags: ['LB1'],
            excerpt: 'Pending verification.',
            sourceUrl: 'https://example.com',
            effectiveDate: '2025-11-01',
            amendmentSource: 'Draft Gazette',
            verificationStatus: 'unverified',
            score: 1.1,
          },
          {
            clauseCode: 'LEGACY-SUPERSEDED',
            instrument: 'MPBL 2015',
            sectionNumber: 'Section 99(1) (2015)',
            title: 'Superseded Rule',
            zoningTags: ['SR1'],
            excerpt: 'Repealed pre-2019 text.',
            sourceUrl: 'https://example.com',
            effectiveDate: '2015-07-01',
            amendmentSource: 'MPBL 2015 Original',
            verificationStatus: 'superseded',
            score: 0.9,
          },
        ],
        workspaceRecords: [],
        backend: 'firestore-fallback',
        latencyMs: 2,
      }),
    });

    const result = await tool.handler(
      { query: 'Section 99(1)' },
      {
        userId: 'user-1',
        tenantId: 'tenant-1',
        sessionId: 'sess-1',
        traceId: 'trace-1',
        budgetRemainingCent: 100,
      }
    );

    const byId = new Map(result.evidence.map((e) => [e.id, e]));
    assert.equal(byId.get('trace-1:bylaw:MPBL-2015-S99-1')?.confidence, 'high');
    assert.equal(byId.get('trace-1:bylaw:DRAFT-UNVERIFIED')?.confidence, 'medium');
    assert.equal(byId.get('trace-1:bylaw:LEGACY-SUPERSEDED')?.confidence, 'medium');
    assert.match(byId.get('trace-1:bylaw:MPBL-2015-S99-1')?.assertions[0] ?? '', /effective 2020-02-03/);
  });

  it('seedBylawClausesToSql upserts effective_date, amendment_source, and verification_status for every corpus clause', async () => {
    const executedQueries: unknown[] = [];
    const res = await seedBylawClausesToSql(BYLAW_CLAUSES_CORPUS, {
      checkSqlActive: async () => true,
      executeSql: async (q) => {
        executedQueries.push(q);
        return { rows: [] };
      },
    });

    assert.equal(res.skipped, false);
    assert.equal(res.seeded, BYLAW_CLAUSES_CORPUS.length);
    assert.equal(executedQueries.length, BYLAW_CLAUSES_CORPUS.length);

    const serializedAll = JSON.stringify(executedQueries);
    assert.match(serializedAll, /amendment_source/);
    assert.match(serializedAll, /verification_status/);
    assert.match(serializedAll, /effective_date = EXCLUDED\.effective_date/);
    assert.match(serializedAll, /amendment_source = EXCLUDED\.amendment_source/);
    assert.match(serializedAll, /verification_status = EXCLUDED\.verification_status/);
    assert.match(serializedAll, /2020-02-03/);
    assert.match(serializedAll, /2025-11-01/);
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
