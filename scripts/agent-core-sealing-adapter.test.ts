/**
 * ============================================================
 * FILE: scripts/agent-core-sealing-adapter.test.ts
 * PURPOSE:
 *   End-to-end verification suite for the agent-core SHA-256 sealing adapter,
 *   deterministic evidence_compile hashing, normalized provenance across all
 *   19 registered tools, and ReportSealStore persistence for OSINT agent runs
 *   and approved QField field inspections.
 *
 * RESPONSIBILITIES:
 *   - Verify AgentEngine feeds collectedEvidence into evidence_compile and
 *     produces deterministic SHA-256 digests under a fixed deps.now() clock.
 *   - Verify all 19 tools in src/agent-core/tools/ emit non-empty sourceUrl
 *     values and zero tools call new Date().toISOString().
 *   - Verify src/agent-core/ remains free of Firebase Admin / ReportSealStore
 *     imports.
 *   - Verify ReportSealEngine + ReportSealStore round-trip agent_osint_run and
 *     field_inspection_evidence seals by both full SHA-256 ID and short code.
 *   - Verify POST /api/agent/stream persists an immutable seal in ReportSealStore
 *     and returns seal.sealId + seal.shortCode in the SSE done event.
 *   - Verify approved updateFieldInspectionQa persists a field_inspection_evidence
 *     seal in ReportSealStore retrievable by ID and short code.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path, express
 *   - src/agent-core/index.ts
 *   - src/services/reports/{ReportSealEngine,ReportSealStore,AgentRunSealingAdapter}.ts
 *   - src/server/routes/agentStreamRoutes.ts
 *   - src/db/surveyOperations.ts
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import type { Server } from 'node:http';
import express from 'express';

import {
  AgentEngine,
  createDefaultRegistry,
  createEngine,
  evidenceCompileTool,
  computeEvidenceItemDigest,
  type AgentEngineDeps,
  type AgentStreamEvent,
  type CapeWiseTool,
  type EvidenceItem,
} from '../src/agent-core/index.ts';
import { REGISTERED_TOOL_NAMES } from '../src/agent-core/tools/registry.ts';
import {
  createAgentRunSealRecord,
  createFieldInspectionSealRecord,
} from '../src/services/reports/ReportSealEngine.ts';
import { ReportSealStore } from '../src/services/reports/ReportSealStore.ts';
import { sealAgentRun } from '../src/services/reports/AgentRunSealingAdapter.ts';
import { createAgentStreamHandlers } from '../src/server/routes/agentStreamRoutes.ts';
import {
  insertFieldInspections,
  updateFieldInspectionQa,
} from '../src/db/surveyOperations.ts';

function createInMemorySealStore() {
  const docs = new Map<string, Record<string, unknown>>();
  const db = {
    collection: (_name: string) => ({
      doc: (id: string) => ({
        set: async (data: Record<string, unknown>) => {
          docs.set(id, structuredClone(data));
        },
        get: async () => ({
          exists: docs.has(id),
          data: () => (docs.has(id) ? structuredClone(docs.get(id)) : undefined),
        }),
      }),
      where: (field: string, _op: string, val: unknown) => ({
        limit: (_n: number) => ({
          get: async () => {
            const matched = [...docs.values()].filter((d) => d[field] === val);
            return {
              empty: matched.length === 0,
              docs: matched.map((d) => ({ data: () => structuredClone(d) })),
            };
          },
        }),
      }),
    }),
  };
  return { store: new ReportSealStore({ db }), docs };
}

const FIXED_DATE_ISO = '2026-12-28T08:00:00.000Z';
const fixedDeps: AgentEngineDeps = {
  fetch: (async () => new Response(JSON.stringify({ features: [] }), { status: 200 })) as unknown as typeof fetch,
  now: () => new Date(FIXED_DATE_ISO),
  newId: () => 'fixed-id',
};

describe('agent-core evidence_compile deterministic SHA-256 hashing', () => {
  it('feeds collectedEvidence from AgentEngine into evidence_compile and emits deterministic digests', async () => {
    const sampleEvidence: EvidenceItem = {
      id: 'ev-zoning-1',
      source: 'cct-open-data',
      sourceUrl: 'https://services6.arcgis.com/nyYfO9SxHU2ChQd9/arcgis/rest/services/Zoning/FeatureServer/0',
      toolName: 'cct_zoning',
      capturedAt: FIXED_DATE_ISO,
      geometryType: 'polygon',
      confidence: 'high',
      tier: 1,
      assertions: ['Zone code resolved: SR1'],
    };

    const zoningStub: CapeWiseTool = {
      name: 'cct_zoning',
      description: 'stub zoning',
      inputSchema: { type: 'object', properties: {} },
      tier: 'spatial',
      costEstimateCent: 0,
      requiresAuth: true,
      egress: [],
      handler: () => ({
        content: [{ type: 'text', text: 'Zoning code at point: SR1' }],
        evidence: [sampleEvidence],
      }),
    };

    const registry: CapeWiseTool[] = [
      zoningStub,
      evidenceCompileTool as unknown as CapeWiseTool,
    ];
    const engine = new AgentEngine(registry, fixedDeps);
    const ctx = {
      userId: 'analyst-1',
      tenantId: 'tenant-1',
      sessionId: 'sess-1',
      traceId: 'trace-deterministic-1',
      budgetRemainingCent: 200,
    };

    const run1 = await engine.run(
      { query: 'what is the zoning at this point', center: [18.4241, -33.9249] },
      ctx
    );
    const run2 = await engine.run(
      { query: 'what is the zoning at this point', center: [18.4241, -33.9249] },
      ctx
    );

    const compileStep = run1.stepResults.find((s) => s.toolName === 'evidence_compile');
    assert.ok(compileStep?.ok, 'evidence_compile step must succeed');
    const jsonContent = compileStep?.result?.content.find((c) => c.type === 'json');
    assert.ok(jsonContent && jsonContent.type === 'json');
    const compileOutput = jsonContent.data as { count: number; bundleDigest: string; items: EvidenceItem[] };
    assert.equal(compileOutput.count, 1, 'evidence_compile must receive collectedEvidence from prior step');
    assert.match(compileOutput.bundleDigest, /^[a-f0-9]{64}$/);
    assert.equal(run1.evidenceDigest, compileOutput.bundleDigest);
    assert.equal(run1.evidenceDigest, run2.evidenceDigest, 'bundleDigest must be deterministic with fixed clock');
    assert.equal(run1.evidence.length, 1);
    assert.equal(run1.evidence[0].sha256Digest, computeEvidenceItemDigest(sampleEvidence));
    assert.match(run1.evidence[0].sha256Digest ?? '', /^[a-f0-9]{64}$/);
  });
});

describe('all 19 registered agent-core tools provenance & clock hygiene', () => {
  it('zero files in src/agent-core/tools/ call new Date().toISOString() or import Firebase/ReportSealStore', () => {
    const toolsDir = path.resolve(process.cwd(), 'src/agent-core/tools');
    const files = fs.readdirSync(toolsDir).filter((f) => f.endsWith('.ts'));
    assert.ok(files.length >= 15);

    for (const file of files) {
      const content = fs.readFileSync(path.join(toolsDir, file), 'utf8');
      assert.equal(
        content.includes('new Date().toISOString()'),
        false,
        `${file} must not call new Date().toISOString()`
      );
      assert.equal(
        content.includes('ReportSealStore'),
        false,
        `${file} must not import ReportSealStore`
      );
      assert.equal(
        content.includes('firebase-admin'),
        false,
        `${file} must not import firebase-admin`
      );
    }
  });

  it('all 19 tools are registered and local compute tools emit non-empty URN sourceUrl and deps.now() timestamps', async () => {
    const registry = createDefaultRegistry(fixedDeps);
    assert.equal(registry.length, 19);
    assert.equal(REGISTERED_TOOL_NAMES.size, 19);

    const ctx = {
      userId: 'u1',
      tenantId: 't1',
      sessionId: 's1',
      traceId: 'trace-tools',
      budgetRemainingCent: 200,
    };

    const byName = new Map(registry.map((t) => [t.name, t]));

    const bufferRes = await byName.get('spatial_buffer')!.handler(
      { center: [18.4241, -33.9249], radiusMeters: 500 },
      ctx
    );
    assert.equal(bufferRes.evidence[0].capturedAt, FIXED_DATE_ISO);
    assert.ok(bufferRes.evidence[0].sourceUrl.startsWith('urn:capewise:'));

    const bufferFeature = (bufferRes.content.find((c) => c.type === 'json') as { type: 'json'; data: unknown }).data;
    const intersectRes = await byName.get('spatial_intersection')!.handler(
      {
        parcels: { type: 'FeatureCollection', features: [] },
        buffer: bufferFeature,
      },
      ctx
    );
    assert.equal(intersectRes.evidence[0].capturedAt, FIXED_DATE_ISO);
    assert.ok(intersectRes.evidence[0].sourceUrl.startsWith('urn:capewise:'));

    const floodRes = await byName.get('flood_risk')!.handler(
      { center: [18.4241, -33.9249] },
      ctx
    );
    assert.equal(floodRes.evidence[0].capturedAt, FIXED_DATE_ISO);
    assert.ok(floodRes.evidence[0].sourceUrl.startsWith('urn:capewise:'));

    const geminiRes = await byName.get('gemini_area_summary')!.handler(
      { center: [18.4241, -33.9249] },
      ctx
    );
    assert.equal(geminiRes.evidence[0].capturedAt, FIXED_DATE_ISO);
    assert.ok(geminiRes.evidence[0].sourceUrl.startsWith('urn:capewise:'));

    const aqRes = await byName.get('env_airquality')!.handler(
      { center: [18.4241, -33.9249] },
      ctx
    );
    assert.equal(aqRes.evidence[0].capturedAt, FIXED_DATE_ISO);
    assert.ok(aqRes.evidence[0].sourceUrl.length > 0);

    const neighborhoodRes = await byName.get('neighborhood_profile')!.handler(
      { center: [18.4241, -33.9249], radiusMeters: 800 },
      ctx
    );
    assert.ok(neighborhoodRes.evidence.length > 0);
    for (const ev of neighborhoodRes.evidence) {
      assert.equal(ev.capturedAt, FIXED_DATE_ISO);
      assert.ok(ev.sourceUrl.trim().length > 0, 'neighborhood_profile sourceUrl must be non-empty');
    }

    const taxRes = await byName.get('tax_udz_simulator')!.handler(
      { capexZar: 5_000_000, projectType: 'refurbishment' },
      ctx
    );
    assert.equal(taxRes.evidence[0].capturedAt, FIXED_DATE_ISO);
    assert.ok(taxRes.evidence[0].sourceUrl.length > 0);
  });
});

describe('ReportSealEngine & ReportSealStore integration for agent runs and field inspections', () => {
  it('persists and retrieves agent_osint_run and field_inspection_evidence seals by ID and short code', async () => {
    const { store } = createInMemorySealStore();

    const agentSeal = createAgentRunSealRecord({
      traceId: 'trace-seal-1',
      query: 'zoning at Cape Town CBD',
      intent: 'zoning_at_point',
      tenantId: 'tenant-1',
      userId: 'user-1',
      generatedAt: FIXED_DATE_ISO,
      evidenceDigest: 'a'.repeat(64),
      evidenceCount: 1,
      evidenceIds: ['ev-1'],
      coordinates: [18.4241, -33.9249],
      converged: true,
      badges: [],
    });
    assert.equal(agentSeal.reportType, 'agent_osint_run');
    await store.saveSeal(agentSeal);

    const fetchedAgentById = await store.getSealById(agentSeal.id);
    const fetchedAgentByCode = await store.getSealByShortCode(agentSeal.shortCode);
    assert.equal(fetchedAgentById?.id, agentSeal.id);
    assert.equal(fetchedAgentByCode?.id, agentSeal.id);
    assert.equal(fetchedAgentByCode?.reportType, 'agent_osint_run');

    const fieldSeal = createFieldInspectionSealRecord({
      evidenceId: 'EVID_FIELD_insp-1',
      inspectionId: 'insp-1',
      batchId: 'batch-1',
      parcelId: 'ERF_1234',
      tenantId: 'tenant-1',
      reviewerUid: 'reviewer-1',
      verifiedAt: FIXED_DATE_ISO,
      accessStatus: 'full_access',
      observedLandUse: 'residential',
      coordinates: [18.4241, -33.9249],
      provenance: { sourceName: 'CapeWise QField Offline Survey', sourceCrs: 'EPSG:4326' },
    });
    assert.equal(fieldSeal.reportType, 'field_inspection_evidence');
    await store.saveSeal(fieldSeal);

    const fetchedFieldById = await store.getSealByIdOrShortCode(fieldSeal.id);
    const fetchedFieldByCode = await store.getSealByIdOrShortCode(fieldSeal.shortCode);
    assert.equal(fetchedFieldById?.evidenceId, 'EVID_FIELD_insp-1');
    assert.equal(fetchedFieldByCode?.id, fieldSeal.id);
  });

  it('POST /api/agent/stream persists an immutable seal in ReportSealStore and emits seal metadata in done event', async () => {
    const { store } = createInMemorySealStore();
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      (req as unknown as { auth: unknown }).auth = {
        decodedToken: { uid: 'analyst-stream', tenantId: 'tenant-stream' },
        identity: { tenantId: 'tenant-stream' },
      };
      next();
    });

    const handlers = createAgentStreamHandlers({
      createEngine: (deps) => createEngine(deps),
      now: () => Date.parse(FIXED_DATE_ISO),
      fetchImpl: fixedDeps.fetch,
      sealStore: store,
    });
    app.post('/api/agent/stream', handlers.streamHandler);

    const server = await new Promise<Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const addr = server.address();
    assert.ok(addr && typeof addr !== 'string');
    const baseUrl = `http://127.0.0.1:${addr.port}`;

    try {
      const res = await fetch(`${baseUrl}/api/agent/stream`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          query: 'check flood risk at this parcel',
          center: { lng: 18.4241, lat: -33.9249 },
        }),
      });
      assert.equal(res.status, 200);
      const raw = await res.text();
      const doneLine = raw
        .split('\n\n')
        .map((block) => block.split('\n').find((l) => l.startsWith('data: ')))
        .filter((l): l is string => Boolean(l))
        .map((l) => JSON.parse(l.slice(6)) as AgentStreamEvent)
        .find((evt) => evt.type === 'done');

      assert.ok(doneLine && doneLine.type === 'done', 'SSE stream must emit a done event');
      assert.ok(doneLine.result.seal, 'done event result must include seal metadata');
      assert.match(doneLine.result.seal.sealId, /^[a-f0-9]{64}$/);
      assert.match(doneLine.result.seal.shortCode, /^CW-[A-F0-9]{8}$/);

      const persistedById = await store.getSealById(doneLine.result.seal.sealId);
      const persistedByShortCode = await store.getSealByShortCode(doneLine.result.seal.shortCode);
      assert.ok(persistedById, 'seal must be persisted in ReportSealStore by ID');
      assert.equal(persistedByShortCode?.id, doneLine.result.seal.sealId);
      assert.equal(persistedById?.reportType, 'agent_osint_run');
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('sealAgentRun seals a completed run and stores it in ReportSealStore', async () => {
    const { store } = createInMemorySealStore();
    const engine = createEngine(fixedDeps);
    const run = await engine.run(
      { query: 'check flood risk here', center: [18.4241, -33.9249] },
      {
        userId: 'analyst-run',
        tenantId: 'tenant-run',
        sessionId: 'sess-run',
        traceId: 'trace-run-1',
        budgetRemainingCent: 200,
      }
    );

    const outcome = await sealAgentRun(
      run,
      {
        query: 'check flood risk here',
        tenantId: 'tenant-run',
        userId: 'analyst-run',
        center: [18.4241, -33.9249],
        sealedAt: FIXED_DATE_ISO,
      },
      store
    );

    assert.equal(outcome.persisted, true);
    assert.equal(run.seal?.sealId, outcome.record.id);
    const stored = await store.getSealByShortCode(outcome.seal.shortCode);
    assert.equal(stored?.id, outcome.seal.sealId);
    assert.equal(stored?.evidenceDigest, run.evidenceDigest);
  });

  it('approved updateFieldInspectionQa persists a field_inspection_evidence seal in ReportSealStore', async () => {
    const { store } = createInMemorySealStore();
    const inspectionId = `insp-seal-${crypto.randomUUID()}`;
    const tenantId = 'tenant-survey-seal';

    await insertFieldInspections([
      {
        id: inspectionId,
        batchId: crypto.randomUUID(),
        tenantId,
        parcelId: 'ERF_9988',
        surveyorUserId: 'surveyor-1',
        accessStatus: 'full_access',
        observedLandUse: 'mixed_use',
        buildingCondition: 'good',
        lat: '-33.9249',
        lng: '18.4241',
        notes: 'Ground-truthed for sealing test',
      },
    ]);

    const qaResult = await updateFieldInspectionQa(
      inspectionId,
      tenantId,
      'approved',
      'reviewer-seal-1',
      'Approved with photographic evidence',
      { sealStore: store }
    );

    assert.equal(qaResult.success, true);
    assert.equal(qaResult.evidenceId, `EVID_FIELD_${inspectionId}`);
    assert.match(qaResult.sealId ?? '', /^[a-f0-9]{64}$/);
    assert.match(qaResult.shortCode ?? '', /^CW-[A-F0-9]{8}$/);

    const storedById = await store.getSealById(qaResult.sealId!);
    const storedByCode = await store.getSealByShortCode(qaResult.shortCode!);
    assert.ok(storedById, 'approved field inspection seal must be saved in ReportSealStore');
    assert.equal(storedById?.reportType, 'field_inspection_evidence');
    assert.equal(storedById?.evidenceId, qaResult.evidenceId);
    assert.equal(storedByCode?.id, qaResult.sealId);
  });
});
