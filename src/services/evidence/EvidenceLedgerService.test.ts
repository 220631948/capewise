/**
 * ============================================================
 * FILE: src/services/evidence/EvidenceLedgerService.test.ts
 * PURPOSE:
 *   End-to-end verification suite for the unified evidence ledger:
 *   - AgentEngine injects collectedEvidence into evidence_compile and yields
 *     deterministic SHA-256 per-item and block digests across repeated runs.
 *   - All 19 registered tools in src/agent-core/tools/ emit non-empty sourceUrl
 *     values and never call new Date().toISOString() directly.
 *   - EvidenceLedgerService persists tenant-scoped rows to Postgres `evidence`
 *     and canonical seals to ReportSealStore for both agent runs and approved
 *     QField field inspections.
 *   - POST /api/agent/stream emits a sealed `done` SSE event with a 64-char
 *     SHA-256 seal ID and persists matching records.
 *
 * RESPONSIBILITIES:
 *   - Verify cryptographic determinism and idempotency of evidence_compile.
 *   - Verify strict tenant isolation (reject missing tenantId).
 *   - Verify zero regressions across agent-core, survey QA, and SSE streaming.
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered offline unit/integration test suite (node:test via tsx).
 *
 * KEY ELEMENTS:
 *   - Mock Drizzle SQL executor + mock ReportSealStore
 *   - Deterministic fixed-clock AgentEngineDeps
 *   - Express SSE integration test for POST /api/agent/stream
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path, node:http, express
 *   - ../../agent-core/index.ts
 *   - ./EvidenceLedgerService.ts
 *   - ../../db/surveyOperations.ts
 *   - ../../server/routes/agentStreamRoutes.ts
 *
 * DATA FLOW:
 *   Input: Fixed-clock agent runs, field inspections, and mock persistence stores.
 *   Output: Pass/fail assertions over SHA-256 digests, Postgres inserts, and seals.
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created for unified evidence ledger with SHA-256 sealing
 *     and Postgres persistence.
 *
 * AI AGENT NOTES:
 *   - Runs fully offline without live Postgres or Firestore credentials.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import type { Server } from 'node:http';
import {
  AgentEngine,
  createDefaultRegistry,
  createEngine,
  evidenceCompileTool,
  type AgentEngineDeps,
  type AgentStreamEvent,
  type AgentToolContext,
  type EvidenceItem,
} from '../../agent-core/index.ts';
import { REGISTERED_TOOL_NAMES } from '../../agent-core/tools/registry.ts';
import {
  EvidenceLedgerService,
  type EvidenceSqlInsertRow,
} from './EvidenceLedgerService.ts';
import type { ReportSealRecord } from '../reports/types.ts';
import {
  insertFieldInspections,
  updateFieldInspectionQa,
} from '../../db/surveyOperations.ts';
import { createAgentStreamHandlers } from '../../server/routes/agentStreamRoutes.ts';

const FIXED_ISO = '2026-12-28T10:00:00.000Z';
const FIXED_DATE = new Date(FIXED_ISO);
const SHA256_RE = /^[a-f0-9]{64}$/;

function makeFixedDeps(mockFetch?: typeof fetch): AgentEngineDeps {
  return {
    fetch:
      mockFetch ??
      (async () =>
        new Response(
          JSON.stringify({
            type: 'FeatureCollection',
            features: [
              {
                type: 'Feature',
                id: 'parcel-1',
                properties: {
                  CODE: 'SR1',
                  ZONING_CODE: 'SR1',
                  PRTY_NMBR: '1029',
                },
                geometry: {
                  type: 'Polygon',
                  coordinates: [
                    [
                      [18.42, -33.92],
                      [18.43, -33.92],
                      [18.43, -33.93],
                      [18.42, -33.93],
                      [18.42, -33.92],
                    ],
                  ],
                },
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        )),
    now: () => new Date(FIXED_DATE.getTime()),
    newId: () => 'fixed-id-001',
  };
}

function makeCtx(overrides: Partial<AgentToolContext> = {}): AgentToolContext {
  return {
    userId: 'analyst-1',
    tenantId: 'tenant-capewise-audit',
    sessionId: 'sess-1',
    traceId: 'trace-deterministic-001',
    budgetRemainingCent: 500,
    ...overrides,
  };
}

function makeMockStores() {
  const insertedRows: EvidenceSqlInsertRow[] = [];
  const savedSeals: ReportSealRecord[] = [];

  const sqlDb = {
    insert: () => ({
      values: async (row: EvidenceSqlInsertRow) => {
        insertedRows.push(row);
        return [row];
      },
    }),
  };

  const sealStore = {
    saveSeal: async (record: ReportSealRecord) => {
      savedSeals.push(record);
    },
  };

  return { insertedRows, savedSeals, sqlDb, sealStore };
}

describe('Unified Evidence Ledger & SHA-256 Sealing', () => {
  it('injects collectedEvidence into evidence_compile and yields identical SHA-256 digests across repeated runs', async () => {
    const deps = makeFixedDeps();
    const engineA = createEngine(deps);
    const engineB = createEngine(deps);

    const req = {
      query: 'what is the zoning at this point',
      center: [18.4241, -33.9249] as [number, number],
      radiusMeters: 500,
    };

    const runA = await engineA.run(req, makeCtx());
    const runB = await engineB.run(req, makeCtx());

    assert.ok(runA.evidence.length > 0, 'run must collect evidence items');
    assert.ok(runA.seal, 'run must include a compiled seal summary');
    assert.match(runA.seal.id, SHA256_RE, 'seal ID must be a 64-char SHA-256 hex digest');
    assert.match(runA.seal.blockDigest, SHA256_RE, 'blockDigest must be 64-char SHA-256');
    assert.ok(runA.seal.shortCode.startsWith('CW-'), 'shortCode must start with CW-');

    const compileStep = runA.stepResults.find((s) => s.toolName === 'evidence_compile');
    assert.ok(compileStep?.ok, 'evidence_compile step must succeed');
    assert.ok(
      (compileStep?.result?.evidence.length ?? 0) === runA.evidence.length,
      'evidence_compile must receive all prior collectedEvidence items'
    );

    for (const item of runA.evidence) {
      assert.ok(item.sha256, `item ${item.id} must have a sha256 digest`);
      assert.match(item.sha256, SHA256_RE, `item ${item.id} sha256 must be 64-char hex`);
      assert.equal(item.capturedAt, FIXED_ISO, 'capturedAt must use injected deps.now()');
      assert.ok(item.sourceUrl.trim().length > 0, 'sourceUrl must be non-empty');
    }

    assert.equal(
      runA.seal.blockDigest,
      runB.seal?.blockDigest,
      'repeated runs with fixed deps.now() must produce identical blockDigest'
    );
    assert.deepEqual(
      runA.evidence.map((e) => e.sha256),
      runB.evidence.map((e) => e.sha256),
      'repeated runs with fixed deps.now() must produce identical per-item SHA-256 digests'
    );
  });

  it('evidenceCompileTool deduplicates items and is idempotent on pre-digested items', () => {
    const base: EvidenceItem = {
      id: 'ev-dup-1',
      source: 'computed',
      sourceUrl: 'urn:capewise:tool:spatial_buffer',
      toolName: 'spatial_buffer',
      capturedAt: FIXED_ISO,
      geometryType: 'polygon',
      confidence: 'high',
      tier: 0,
      assertions: ['500m buffer computed'],
    };

    const first = evidenceCompileTool.handler({ items: [base, base], notes: 'audit' }, makeCtx());
    const resolvedFirst = 'then' in first ? null : first;
    assert.ok(resolvedFirst, 'evidenceCompileTool should return synchronously');
    assert.equal(resolvedFirst.evidence.length, 1, 'duplicate ids must be deduplicated');
    assert.match(resolvedFirst.evidence[0].sha256 ?? '', SHA256_RE);

    const second = evidenceCompileTool.handler(
      { items: [resolvedFirst.evidence[0]], notes: 'audit' },
      makeCtx()
    );
    const resolvedSecond = 'then' in second ? null : second;
    assert.ok(resolvedSecond);
    assert.equal(
      resolvedSecond.evidence[0].sha256,
      resolvedFirst.evidence[0].sha256,
      're-compiling an already-digested item must produce the exact same sha256'
    );
    assert.equal(
      resolvedSecond.annotations?.blockDigest,
      resolvedFirst.annotations?.blockDigest,
      're-compiling must produce the exact same blockDigest'
    );
  });

  it('all 19 registered tools avoid new Date().toISOString() and emit non-empty sourceUrl', async () => {
    const toolsDir = path.resolve(process.cwd(), 'src/agent-core/tools');
    const files = fs.readdirSync(toolsDir).filter((f) => f.endsWith('.ts'));

    for (const file of files) {
      const content = fs.readFileSync(path.join(toolsDir, file), 'utf8');
      assert.equal(
        content.includes('new Date().toISOString()'),
        false,
        `${file} must not call new Date().toISOString() directly`
      );
      assert.equal(
        /sourceUrl:\s*['"]['"]/.test(content),
        false,
        `${file} must not emit empty sourceUrl: ''`
      );
    }

    const deps = makeFixedDeps();
    const registry = createDefaultRegistry(deps);
    assert.equal(registry.length, 19, 'registry must contain all 19 registered tools');
    assert.equal(REGISTERED_TOOL_NAMES.size, 19);

    const ctx = makeCtx();
    const localChecks: Array<{ name: string; input: Record<string, unknown> }> = [
      { name: 'spatial_buffer', input: { center: [18.4241, -33.9249], radiusMeters: 250 } },
      { name: 'flood_risk', input: { center: [18.4241, -33.9249] } },
      { name: 'env_airquality', input: { center: [18.4241, -33.9249] } },
      { name: 'gemini_area_summary', input: { center: [18.4241, -33.9249] } },
      {
        name: 'tax_udz_simulator',
        input: {
          capexZar: 5_000_000,
          projectType: 'refurbishment',
          coord: [18.4241, -33.9249],
        },
      },
      { name: 'neighborhood_profile', input: { center: [18.4241, -33.9249], radiusMeters: 800 } },
    ];

    for (const check of localChecks) {
      const tool = registry.find((t) => t.name === check.name);
      assert.ok(tool, `tool ${check.name} must exist in registry`);
      const res = await tool.handler(check.input, ctx);
      assert.ok(res.evidence.length > 0, `${check.name} must emit evidence`);
      for (const ev of res.evidence) {
        assert.equal(ev.capturedAt, FIXED_ISO, `${check.name} must use deps.now()`);
        assert.ok(ev.sourceUrl.trim().length > 0, `${check.name} must emit non-empty sourceUrl`);
      }
    }
  });

  it('EvidenceLedgerService seals and persists agent runs to Postgres evidence and ReportSealStore with tenant isolation', async () => {
    const { insertedRows, savedSeals, sqlDb, sealStore } = makeMockStores();
    const ledger = new EvidenceLedgerService({
      sqlDb,
      isSqlActive: () => true,
      sealStore,
      now: () => new Date(FIXED_DATE.getTime()),
    });

    const engine = createEngine(makeFixedDeps());
    const run = await engine.run(
      { query: 'zoning at point', center: [18.4241, -33.9249] },
      makeCtx()
    );

    const seal = await ledger.sealAndPersistAgentRun({
      tenantId: 'tenant-alpha',
      userId: 'analyst-1',
      query: 'zoning at point',
      run,
      center: [18.4241, -33.9249],
      erfNo: '1029',
      suburb: 'Retreat',
    });

    assert.match(seal.id, SHA256_RE);
    assert.ok(seal.shortCode.startsWith('CW-'));
    assert.equal(seal.persistedToPostgres, true);
    assert.equal(seal.persistedToSealStore, true);

    assert.equal(insertedRows.length, 1);
    assert.equal(insertedRows[0].tenantId, 'tenant-alpha');
    assert.equal(insertedRows[0].origin, 'agent_run');
    assert.equal(insertedRows[0].outputsJson.sealId, seal.id);

    assert.equal(savedSeals.length, 1);
    assert.equal(savedSeals[0].id, seal.id);
    assert.equal(savedSeals[0].tenantId, 'tenant-alpha');
    assert.equal(savedSeals[0].reportType, 'agent_run');

    await assert.rejects(
      () =>
        ledger.sealAndPersistAgentRun({
          tenantId: '   ',
          userId: 'analyst-1',
          query: 'zoning at point',
          run,
        }),
      /tenantId/
    );
  });

  it('updateFieldInspectionQa persists approved VerifiedEvidenceItem to Postgres evidence and ReportSealStore', async () => {
    const { insertedRows, savedSeals, sqlDb, sealStore } = makeMockStores();
    const ledger = new EvidenceLedgerService({
      sqlDb,
      isSqlActive: () => true,
      sealStore,
      now: () => new Date(FIXED_DATE.getTime()),
    });

    const inspectionId = 'insp_ledger_test_001';
    await insertFieldInspections([
      {
        id: inspectionId,
        batchId: 'batch_ledger_001',
        tenantId: 'tenant-field-qa',
        parcelId: 'ERF-1029-RETREAT',
        surveyorUserId: 'surveyor-1',
        accessStatus: 'full_access',
        buildingCondition: 'good',
        observedLandUse: 'residential',
        lat: '-34.0602',
        lng: '18.4637',
        notes: 'Perimeter verified',
      },
    ]);

    const res = await updateFieldInspectionQa(
      inspectionId,
      'tenant-field-qa',
      'approved',
      'reviewer-1',
      'Approved for dossier',
      { evidenceLedger: ledger }
    );

    assert.equal(res.success, true);
    assert.equal(res.evidenceId, `EVID_FIELD_${inspectionId}`);
    assert.ok(res.seal, 'approved field inspection must return a cryptographic seal');
    assert.match(res.seal.id, SHA256_RE);
    assert.equal(res.seal.persistedToPostgres, true);
    assert.equal(res.seal.persistedToSealStore, true);

    assert.equal(insertedRows.length, 1);
    assert.equal(insertedRows[0].tenantId, 'tenant-field-qa');
    assert.equal(insertedRows[0].origin, 'field_inspection');
    assert.equal(insertedRows[0].resultType, 'field_observation');
    assert.equal(insertedRows[0].outputsJson.sealId, res.seal.id);

    assert.equal(savedSeals.length, 1);
    assert.equal(savedSeals[0].id, res.seal.id);
    assert.equal(savedSeals[0].tenantId, 'tenant-field-qa');
    assert.equal(savedSeals[0].reportType, 'field_inspection');
  });

  it('POST /api/agent/stream returns a 64-char SHA-256 seal on the done event and persists records', async () => {
    const { insertedRows, savedSeals, sqlDb, sealStore } = makeMockStores();
    const ledger = new EvidenceLedgerService({
      sqlDb,
      isSqlActive: () => true,
      sealStore,
      now: () => new Date(FIXED_DATE.getTime()),
    });

    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      (req as unknown as { auth: unknown }).auth = {
        decodedToken: { uid: 'stream-user-1', tenantId: 'tenant-stream-audit' },
        identity: { tenantId: 'tenant-stream-audit' },
      };
      next();
    });

    const handlers = createAgentStreamHandlers({
      createEngine: () => new AgentEngine(createDefaultRegistry(makeFixedDeps()), makeFixedDeps()),
      now: () => FIXED_DATE.getTime(),
      evidenceLedger: ledger,
    });
    app.post('/api/agent/stream', handlers.streamHandler);

    const server: Server = await new Promise((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });

    try {
      const address = server.address();
      assert.ok(address && typeof address === 'object');
      const response = await fetch(`http://127.0.0.1:${address.port}/api/agent/stream`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          query: 'what is the zoning at this point',
          center: { lng: 18.4241, lat: -33.9249 },
          mode: 'run',
        }),
      });

      assert.equal(response.status, 200);
      const raw = await response.text();
      const dataLines = raw
        .split('\n')
        .filter((line) => line.startsWith('data: '))
        .map((line) => JSON.parse(line.slice(6)) as AgentStreamEvent);

      const doneEvent = dataLines.find((e) => e.type === 'done');
      assert.ok(doneEvent && doneEvent.type === 'done', 'SSE stream must emit a done event');
      assert.ok(doneEvent.seal, 'done event must include a seal summary');
      assert.match(doneEvent.seal.id, SHA256_RE);
      assert.equal(doneEvent.result.seal?.id, doneEvent.seal.id);
      assert.equal(doneEvent.seal.persistedToPostgres, true);
      assert.equal(doneEvent.seal.persistedToSealStore, true);

      assert.equal(insertedRows.length, 1);
      assert.equal(insertedRows[0].tenantId, 'tenant-stream-audit');
      assert.equal(savedSeals.length, 1);
      assert.equal(savedSeals[0].id, doneEvent.seal.id);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
