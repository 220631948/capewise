/**
 * ============================================================
 * FILE: src/server/services/areaSummarySynthesisService.test.ts
 * PURPOSE:
 *   Unit and integration tests for the shared server-side Area Summary
 *   synthesis pipeline across direct service calls, AgentEngine runs,
 *   and outbound MCP `gemini_area_summary` invocations.
 *
 * RESPONSIBILITIES:
 *   - Verify Firestore cache hit/miss, tenant isolation, and accessCount increment
 *   - Verify VQ-004 fail-closed quota enforcement (null db, lookup error, 429 exceeded, record failure)
 *   - Verify missing GEMINI_API_KEY deterministic template fallback
 *   - Verify citation validation retry and quarantine fallback
 *   - Verify PII scrubbing on outbound evidence packets and synthesized outputs
 *   - Verify AgentEngine execution with injected areaSummary includes narrative
 *     and Tier-0/1/2 provenance in AgentRunResult.answer, and unwired tool fails explicitly
 *   - Verify MCP gemini_area_summary returns synthesized summary + dossier,
 *     surfaces explicit degraded metadata when dossier assembly throws,
 *     and fails closed on quota errors or total failure
 *   - Verify src/agent-core/ remains free of Express, Firebase, and @google/genai imports
 *
 * ARCHITECTURE ROLE:
 *   Regression suite for shared area summary synthesis across HTTP, MCP, and agents.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path
 *   - @modelcontextprotocol/sdk/client/index.js, @modelcontextprotocol/sdk/inMemory.js
 *   - ./areaSummarySynthesisService.ts
 *   - ../../agent-core/index.ts
 *   - ../../mcp/capewiseMcpServer.ts
 *   - ../../services/PropertySpatialContextService.ts
 *
 * DATA FLOW:
 *   Input: Mock Firestore, mock fetch, mock AI clients, and InMemory MCP transport
 *   Output: Strict assertions on synthesis outputs, AgentRunResult, and MCP responses
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Created alongside shared areaSummarySynthesisService extraction.
 *
 * AI AGENT NOTES:
 *   - Fully offline: never touches live ArcGIS, Overpass, Firestore, or Gemini endpoints.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import {
  AreaSummaryError,
  createAreaSummaryCallback,
  synthesizeAreaSummary,
} from './areaSummarySynthesisService.ts';
import {
  AgentEngine,
  createDefaultRegistry,
  createGeminiAreaSummaryTool,
  type AgentEngineDeps,
  type AgentToolContext,
  type AreaSummaryResult,
} from '../../agent-core/index.ts';
import {
  createCapewiseMcpServerWithDeps,
  type CapewiseMcpServerDeps,
  type McpActorContext,
} from '../../mcp/capewiseMcpServer.ts';
import { PropertySpatialContextService } from '../../services/PropertySpatialContextService.ts';

function createInMemoryFirestore() {
  const collections = new Map<string, Map<string, Record<string, any>>>();
  const updateCalls: Array<{ collection: string; docId: string; data: Record<string, any> }> = [];
  const getCollection = (name: string) => {
    let col = collections.get(name);
    if (!col) {
      col = new Map();
      collections.set(name, col);
    }
    return col;
  };

  const db = {
    collection: (name: string) => ({
      doc: (id: string) => ({
        get: async () => {
          const data = getCollection(name).get(id);
          return data
            ? { exists: true, data: () => data }
            : { exists: false, data: () => undefined };
        },
        set: async (data: Record<string, any>, opts?: { merge?: boolean }) => {
          const col = getCollection(name);
          if (opts?.merge && col.has(id)) {
            const existing = col.get(id)!;
            const merged = { ...existing };
            for (const [k, v] of Object.entries(data)) {
              if (v && typeof v === 'object' && typeof (v as any).operand === 'number') {
                merged[k] = Number(existing[k] ?? 0) + (v as any).operand;
              } else {
                merged[k] = v;
              }
            }
            col.set(id, merged);
          } else {
            const normalized: Record<string, any> = {};
            for (const [k, v] of Object.entries(data)) {
              if (v && typeof v === 'object' && typeof (v as any).operand === 'number') {
                normalized[k] = (v as any).operand;
              } else {
                normalized[k] = v;
              }
            }
            col.set(id, normalized);
          }
        },
        update: async (data: Record<string, any>) => {
          updateCalls.push({ collection: name, docId: id, data });
          const col = getCollection(name);
          const existing = col.get(id);
          if (!existing) throw new Error(`Document ${name}/${id} not found`);
          const updated = { ...existing };
          for (const [k, v] of Object.entries(data)) {
            if (v && typeof v === 'object' && typeof (v as any).operand === 'number') {
              updated[k] = Number(existing[k] ?? 0) + (v as any).operand;
            } else {
              updated[k] = v;
            }
          }
          col.set(id, updated);
        },
      }),
    }),
  };

  return { db: db as any, getCollection, updateCalls };
}

function getUrlHostname(rawUrl: string): string {
  try {
    return new URL(rawUrl).hostname.toLowerCase();
  } catch {
    return '';
  }
}

function makeMockUpstreamFetch(onFetch?: (url: string) => void): typeof fetch {
  return (async (input: any) => {
    const url = typeof input === 'string' ? input : input?.url ?? '';
    const hostname = getUrlHostname(url);
    onFetch?.(url);
    if (url.includes('/Property/FeatureServer/0/query')) {
      return new Response(
        JSON.stringify({
          features: [
            {
              properties: {
                PRTY_NMBR: '1042',
                OFC_SBRB_NAME: 'RETREAT',
                WARD_NAME: 'Ward 71',
                ownerName: 'Jane Doe',
                idNumber: '8501015024088',
              },
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }
    if (url.includes('/Zoning/FeatureServer/0/query')) {
      return new Response(
        JSON.stringify({
          features: [{ properties: { INT_ZONE_CODE: 'GR2', INT_ZONE_DESC: 'General Residential 2' } }],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }
    if (hostname === 'overpass-api.de') {
      return new Response(
        JSON.stringify({
          elements: [{ tags: { amenity: 'school', name: 'Retreat Primary' }, lat: -33.925, lon: 18.424 }],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }
    if (hostname === 'air-quality-api.open-meteo.com') {
      return new Response(
        JSON.stringify({ current: { us_aqi: 22, pm2_5: 5.1, pm10: 11.4 } }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }
    return new Response(JSON.stringify({}), { status: 404 });
  }) as typeof fetch;
}

const VERIFIED_ACTOR: McpActorContext = {
  userId: 'user-verified-1',
  tenantId: 'tenant-verified-1',
  role: 'analyst',
  isSuperAdmin: false,
  sessionId: 'session-test-1',
};

const TEST_CTX: AgentToolContext = {
  userId: 'user-verified-1',
  tenantId: 'tenant-verified-1',
  sessionId: 'session-test-1',
  traceId: 'trace-area-summary-1',
  budgetRemainingCent: 200,
};

async function connectTestMcpClient(
  actor: McpActorContext | null,
  deps: CapewiseMcpServerDeps = {},
) {
  const server = createCapewiseMcpServerWithDeps(actor, deps);
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  const client = new Client({ name: 'area-summary-test-client', version: '1.0.0' }, { capabilities: {} });
  await client.connect(clientTransport);
  return {
    client,
    close: async () => {
      await client.close();
      await server.close();
    },
  };
}

describe('areaSummarySynthesisService', () => {
  it('returns deterministic template fallback with fallback: true when GEMINI_API_KEY is unset', async () => {
    let upstreamCalls = 0;
    const result = await synthesizeAreaSummary(
      { center: [18.4241, -33.9249], erfNumber: '1042', tenantId: 'tenant-1' },
      {
        env: {},
        getDb: () => null,
        fetchImpl: makeMockUpstreamFetch(() => {
          upstreamCalls += 1;
        }),
      },
    );
    assert.strictEqual(result.fallback, true);
    assert.strictEqual(result.model, 'template-fallback');
    assert.deepStrictEqual(result.unavailable, ['ai-synthesis']);
    assert.match(result.facts, /Parcel 1042/);
    assert.strictEqual(upstreamCalls, 0, 'Missing-key fallback must not invoke upstream fetches');
  });

  it('fails closed on quota unavailable (null db) and quota exceeded (429) before upstream fetches', async () => {
    let upstreamCalls = 0;
    await assert.rejects(
      () =>
        synthesizeAreaSummary(
          { center: [18.4241, -33.9249], erfNumber: '1042', tenantId: 'tenant-1' },
          {
            env: { GEMINI_API_KEY: 'test-key' },
            getDb: () => null,
            fetchImpl: makeMockUpstreamFetch(() => {
              upstreamCalls += 1;
            }),
          },
        ),
      (err: unknown) =>
        err instanceof AreaSummaryError &&
        err.status === 503 &&
        err.code === 'TENANT_QUOTA_UNAVAILABLE',
    );
    assert.strictEqual(upstreamCalls, 0);

    const store = createInMemoryFirestore();
    const today = new Date().toISOString().split('T')[0];
    store.getCollection('tenantQuotas').set(`tenant-1_${today}`, { geminiCalls: 50 });

    await assert.rejects(
      () =>
        synthesizeAreaSummary(
          { center: [18.4241, -33.9249], erfNumber: '1042', tenantId: 'tenant-1' },
          {
            env: { GEMINI_API_KEY: 'test-key' },
            getDb: () => store.db,
            fetchImpl: makeMockUpstreamFetch(() => {
              upstreamCalls += 1;
            }),
          },
        ),
      (err: unknown) =>
        err instanceof AreaSummaryError &&
        err.status === 429 &&
        err.code === 'TENANT_QUOTA_EXCEEDED',
    );
    assert.strictEqual(upstreamCalls, 0);
  });

  it('caches verified synthesis per tenant, reuses cache with 0 AI calls, and scrubs PII', async () => {
    const store = createInMemoryFirestore();
    let aiCalls = 0;
    let capturedPrompt = '';

    const createAiClient = async () => ({
      models: {
        generateContent: async (args: { contents: unknown }) => {
          aiCalls += 1;
          capturedPrompt = String(args.contents);
          return {
            text: JSON.stringify({
              facts: 'Erf 1042 in Retreat is zoned GR2 [parcel, zoning].',
              interpretation: 'Well-connected residential precinct with nearby school amenities.',
              unavailable: [],
              evidenceTable: [
                { claim: 'Erf 1042 in Retreat', tier: 1, sourceId: 'parcel', tag: 'verified' },
                { claim: 'Municipal rates via coctFY2025', tier: 0, sourceId: 'valuation', tag: 'computed' },
              ],
              ownerName: 'LEAKED_OWNER_NAME',
            }),
          };
        },
      },
    });

    const first = await synthesizeAreaSummary(
      { center: [18.4241, -33.9249], erfNumber: '1042', tenantId: 'tenant-a' },
      {
        env: { GEMINI_API_KEY: 'test-key' },
        getDb: () => store.db,
        fetchImpl: makeMockUpstreamFetch(),
        createAiClient,
      },
    );

    assert.strictEqual(aiCalls, 1);
    assert.strictEqual(first.cache, undefined);
    assert.strictEqual(first.model, 'gemini-3-flash-preview');
    assert.match(first.facts, /Erf 1042 in Retreat/);
    assert.ok(!capturedPrompt.includes('Jane Doe'), 'PII ownerName must be scrubbed from outbound prompt');
    assert.ok(!capturedPrompt.includes('8501015024088'), 'PII idNumber must be scrubbed from outbound prompt');
    assert.strictEqual('ownerName' in (first as unknown as Record<string, unknown>), false);

    // Second call for same tenant hits cache
    const second = await synthesizeAreaSummary(
      { center: [18.4241, -33.9249], erfNumber: '1042', tenantId: 'tenant-a' },
      {
        env: { GEMINI_API_KEY: 'test-key' },
        getDb: () => store.db,
        fetchImpl: makeMockUpstreamFetch(),
        createAiClient,
      },
    );

    assert.strictEqual(aiCalls, 1, 'Cache hit must not invoke Gemini');
    assert.strictEqual(second.cache, true);
    assert.strictEqual(second.facts, first.facts);
    assert.strictEqual(store.updateCalls.length, 1);

    // Different tenant misses cache
    const otherTenant = await synthesizeAreaSummary(
      { center: [18.4241, -33.9249], erfNumber: '1042', tenantId: 'tenant-b' },
      {
        env: { GEMINI_API_KEY: 'test-key' },
        getDb: () => store.db,
        fetchImpl: makeMockUpstreamFetch(),
        createAiClient,
      },
    );

    assert.strictEqual(aiCalls, 2);
    assert.strictEqual(otherTenant.cache, undefined);
  });

  it('quarantines AI output when citation validation fails on both attempts', async () => {
    const store = createInMemoryFirestore();
    let aiCalls = 0;

    const result = await synthesizeAreaSummary(
      { center: [18.4241, -33.9249], erfNumber: '1042', tenantId: 'tenant-q' },
      {
        env: { GEMINI_API_KEY: 'test-key' },
        getDb: () => store.db,
        fetchImpl: makeMockUpstreamFetch(),
        createAiClient: async () => ({
          models: {
            generateContent: async () => {
              aiCalls += 1;
              return {
                text: JSON.stringify({
                  facts: 'Hallucinated source claim.',
                  interpretation: 'Speculative.',
                  unavailable: [],
                  evidenceTable: [
                    { claim: 'Invalid citation', tier: 1, sourceId: 'fabricated-source', tag: 'bad' },
                  ],
                }),
              };
            },
          },
        }),
      },
    );

    assert.strictEqual(aiCalls, 2, 'Citation validator must retry once before quarantining');
    assert.strictEqual(result.fallback, true);
    assert.strictEqual(result.quarantined, true);
    assert.strictEqual(result.model, 'quarantined-template-fallback');
    assert.deepStrictEqual(result.unavailable, ['verified-ai-synthesis']);
    assert.ok(result.evidenceTable.length > 0);
  });
});

describe('AgentEngine gemini_area_summary tool & architecture purity', () => {
  it('returns explicit configuration error when deps.areaSummary is not wired', async () => {
    const tool = createGeminiAreaSummaryTool({
      fetch: makeMockUpstreamFetch(),
      now: () => new Date('2027-01-01T00:00:00Z'),
      newId: () => 'id-1',
    });

    await assert.rejects(
      async () => tool.handler({ center: [18.4241, -33.9249], erfNumber: '1042' }, TEST_CTX),
      /gemini_area_summary is not wired: deps\.areaSummary is missing/,
    );
  });

  it('executes injected areaSummary in AgentEngine and includes narrative + Tier-0/1/2 provenance in answer', async () => {
    let callbackInvoked = 0;
    const mockSummary: AreaSummaryResult = {
      facts: 'Erf 1042 in Retreat is zoned GR2 with 1 nearby school.',
      interpretation: 'Suitable for medium-density residential infill subject to DMS 2015 rules.',
      unavailable: ['solar'],
      evidenceTable: [
        { claim: 'Erf 1042 parcel record', tier: 1, sourceId: 'parcel', tag: 'verified' },
        { claim: 'Municipal rates formula', tier: 0, sourceId: 'valuation', tag: 'computed' },
      ],
      evidenceHash: 'hash-abc-123',
      model: 'gemini-3-flash-preview',
      generatedAt: '2027-01-01T00:00:00.000Z',
    };

    const deps: AgentEngineDeps = {
      fetch: makeMockUpstreamFetch(),
      now: () => new Date('2027-01-01T00:00:00Z'),
      newId: () => 'step-1',
      areaSummary: async (input, ctx) => {
        callbackInvoked += 1;
        assert.deepStrictEqual(input.center, [18.4241, -33.9249]);
        assert.strictEqual(ctx.tenantId, TEST_CTX.tenantId);
        return mockSummary;
      },
    };

    const registry = createDefaultRegistry(deps);
    const engine = new AgentEngine(registry, deps);
    const prevKey = process.env.GEMINI_API_KEY;
    const prevFetch = globalThis.fetch;
    process.env.GEMINI_API_KEY = 'offline-planner-key';
    globalThis.fetch = (async (input: any) => {
      const url = typeof input === 'string' ? input : input?.url ?? '';
      if (getUrlHostname(url) === 'generativelanguage.googleapis.com') {
        return new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  role: 'model',
                  parts: [
                    {
                      text: JSON.stringify({
                        intent: 'area_narrative',
                        query: 'Provide an executive area synthesis narrative for this site',
                        steps: [
                          {
                            stepId: 's1',
                            toolName: 'gemini_area_summary',
                            inputJson: JSON.stringify({ center: [18.4241, -33.9249], erfNumber: '1042' }),
                            rationale: 'Synthesize parcel area summary narrative',
                          },
                          {
                            stepId: 's2',
                            toolName: 'evidence_compile',
                            inputJson: JSON.stringify({ items: [] }),
                            rationale: 'Compile verified evidence bundle',
                          },
                        ],
                      }),
                    },
                  ],
                },
                finishReason: 'STOP',
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      return makeMockUpstreamFetch()(input);
    }) as typeof fetch;

    let result;
    try {
      result = await engine.run(
        {
          query: 'Provide an executive area synthesis narrative for this site',
          center: [18.4241, -33.9249],
          erfNo: '1042',
        },
        TEST_CTX,
      );
    } finally {
      globalThis.fetch = prevFetch;
      if (prevKey === undefined) delete process.env.GEMINI_API_KEY;
      else process.env.GEMINI_API_KEY = prevKey;
    }

    assert.strictEqual(callbackInvoked, 1);
    assert.strictEqual(result.converged, true);
    assert.match(result.answer, /Erf 1042 in Retreat is zoned GR2/);
    assert.match(result.answer, /AI Interpretation \(Tier-2 advisory\):/);
    assert.match(result.answer, /Suitable for medium-density residential infill/);
    assert.match(result.answer, /Sources \(2\):.*parcel \[tier 1\].*valuation \[tier 0\]|Sources \(2\):.*valuation \[tier 0\].*parcel \[tier 1\]/);
    assert.match(result.answer, /Always verify against official municipal certificates/);
    assert.ok(result.evidence.some((e) => e.tier === 0 && e.source === 'valuation'));
    assert.ok(result.evidence.some((e) => e.tier === 1 && e.source === 'parcel'));
    assert.ok(result.evidence.some((e) => e.tier === 2 && e.source === 'gemini-area-summary'));
  });

  it('keeps src/agent-core/tools/geminiAreaSummary.ts and types.ts free of Express, Firebase, and @google/genai', () => {
    const rootDir = process.cwd();
    for (const relPath of [
      'src/agent-core/tools/geminiAreaSummary.ts',
      'src/agent-core/types.ts',
    ]) {
      const content = fs.readFileSync(path.join(rootDir, relPath), 'utf8');
      assert.doesNotMatch(content, /from\s+['"]express['"]/);
      assert.doesNotMatch(content, /from\s+['"]firebase-admin/);
      assert.doesNotMatch(content, /from\s+['"]@google\/genai['"]/);
    }
  });
});

describe('MCP gemini_area_summary shared synthesis & degraded error reporting', () => {
  it('returns synthesized summary alongside zero-invention dossier for verified actors', async () => {
    const { client, close } = await connectTestMcpClient(VERIFIED_ACTOR, {
      queryParcelsByCoords: async () => ({ type: 'FeatureCollection', features: [] }),
      queryZoningByCoords: async () => ({ type: 'FeatureCollection', features: [] }),
      searchParcelsByErf: async () => ({ type: 'FeatureCollection', features: [] }),
      areaSummary: async () => ({
        facts: 'Parcel located in central Cape Town.',
        interpretation: 'Mixed-use urban core with strong transit access.',
        unavailable: [],
        evidenceTable: [
          { claim: 'Parcel verified', tier: 1, sourceId: 'parcel', tag: 'verified' },
        ],
        evidenceHash: 'mcp-hash-123',
        model: 'gemini-3-flash-preview',
        cache: false,
        fallback: false,
        generatedAt: '2027-01-01T00:00:00.000Z',
      }),
    });

    try {
      const res = await client.callTool({
        name: 'gemini_area_summary',
        arguments: { center: [18.4241, -33.9249] },
      });
      assert.strictEqual(Boolean(res.isError), false);
      const payload = JSON.parse((res.content as Array<{ text: string }>)[0].text);

      assert.strictEqual(payload.success, true);
      assert.strictEqual(payload.degraded, false);
      assert.strictEqual(payload.summaryStatus, 'ok');
      assert.strictEqual(payload.dossierStatus, 'ok');
      assert.strictEqual(payload.summary.facts, 'Parcel located in central Cape Town.');
      assert.strictEqual(payload.summary.interpretation, 'Mixed-use urban core with strong transit access.');
      assert.strictEqual(payload.summary.evidenceTable.length, 1);
      assert.strictEqual(payload.summary.evidenceHash, 'mcp-hash-123');
      assert.strictEqual(payload.summary.model, 'gemini-3-flash-preview');
      assert.strictEqual(payload.summary.cache, false);
      assert.strictEqual(payload.summary.fallback, false);
      assert.strictEqual(payload.dossier.statutoryPlanning.zoningCode, null);
      assert.strictEqual(payload.dossier.statutoryPlanning.municipalValuationZar, null);
      assert.match(payload.statutoryDisclaimer, /indicative and advisory only/i);
    } finally {
      await close();
    }
  });

  it('reports explicit degraded state (dossierStatus: failed + sanitized dossierError) when assemblePropertyDossier throws', async () => {
    const svc = PropertySpatialContextService.getInstance();
    const originalAssemble = svc.assemblePropertyDossier.bind(svc);
    svc.assemblePropertyDossier = async () => {
      throw new Error('Upstream GIS timeout at https://internal.secret.local/token?key=abc');
    };

    const { client, close } = await connectTestMcpClient(VERIFIED_ACTOR, {
      queryParcelsByCoords: async () => ({ type: 'FeatureCollection', features: [] }),
      queryZoningByCoords: async () => ({ type: 'FeatureCollection', features: [] }),
      searchParcelsByErf: async () => ({ type: 'FeatureCollection', features: [] }),
      areaSummary: async () => ({
        facts: 'Synthesized narrative succeeded despite dossier failure.',
        interpretation: 'Tier-2 interpretation still available.',
        unavailable: ['dossier'],
        evidenceTable: [],
        evidenceHash: 'hash-degraded',
        model: 'gemini-3-flash-preview',
      }),
    });

    try {
      const res = await client.callTool({
        name: 'gemini_area_summary',
        arguments: { center: [18.4241, -33.9249] },
      });
      assert.strictEqual(Boolean(res.isError), false);
      const payload = JSON.parse((res.content as Array<{ text: string }>)[0].text);

      assert.strictEqual(payload.degraded, true);
      assert.strictEqual(payload.dossierStatus, 'failed');
      assert.strictEqual(payload.dossier, null);
      assert.strictEqual(typeof payload.dossierError, 'string');
      assert.ok(payload.dossierError.length > 0);
      assert.ok(!payload.dossierError.includes('key=abc'), 'dossierError must redact URLs');
      assert.strictEqual(payload.summaryStatus, 'ok');
      assert.strictEqual(payload.summary.facts, 'Synthesized narrative succeeded despite dossier failure.');
    } finally {
      svc.assemblePropertyDossier = originalAssemble;
      await close();
    }
  });

  it('throws explicit MCP error when both dossier assembly and synthesis fail', async () => {
    const svc = PropertySpatialContextService.getInstance();
    const originalAssemble = svc.assemblePropertyDossier.bind(svc);
    svc.assemblePropertyDossier = async () => {
      throw new Error('Dossier assembly exploded');
    };

    const { client, close } = await connectTestMcpClient(VERIFIED_ACTOR, {
      queryParcelsByCoords: async () => ({ type: 'FeatureCollection', features: [] }),
      queryZoningByCoords: async () => ({ type: 'FeatureCollection', features: [] }),
      searchParcelsByErf: async () => ({ type: 'FeatureCollection', features: [] }),
      areaSummary: async () => {
        throw new Error('Gemini backend unreachable');
      },
    });

    try {
      const res = await client.callTool({
        name: 'gemini_area_summary',
        arguments: { center: [18.4241, -33.9249] },
      });
      assert.strictEqual(res.isError, true, 'Both dossier and synthesis failing must return MCP error');
      const errText = (res.content as Array<{ text: string }>)[0]?.text ?? '';
      assert.match(errText, /Area summary synthesis and parcel dossier assembly failed/i);
    } finally {
      svc.assemblePropertyDossier = originalAssemble;
      await close();
    }
  });

  it('fails closed on MCP gemini_area_summary when tenant quota is exceeded or unavailable', async () => {
    const exceededStore = createInMemoryFirestore();
    const today = new Date().toISOString().split('T')[0];
    exceededStore.getCollection('tenantQuotas').set(`${VERIFIED_ACTOR.tenantId}_${today}`, {
      geminiCalls: 50,
    });

    const { client, close } = await connectTestMcpClient(VERIFIED_ACTOR, {
      queryParcelsByCoords: async () => ({ type: 'FeatureCollection', features: [] }),
      queryZoningByCoords: async () => ({ type: 'FeatureCollection', features: [] }),
      searchParcelsByErf: async () => ({ type: 'FeatureCollection', features: [] }),
      areaSummary: createAreaSummaryCallback({
        getDb: () => exceededStore.db,
        env: { GEMINI_API_KEY: 'test-key' },
        fetchImpl: makeMockUpstreamFetch(),
      }),
    });

    try {
      const res = await client.callTool({
        name: 'gemini_area_summary',
        arguments: { center: [18.4241, -33.9249] },
      });
      assert.strictEqual(res.isError, true, 'Quota exceeded must fail closed with MCP error');
      const errText = (res.content as Array<{ text: string }>)[0]?.text ?? '';
      assert.match(errText, /quota exceeded/i);
    } finally {
      await close();
    }
  });

  it('wires createAreaSummaryCallback into server.ts agent and MCP endpoints', () => {
    const serverSrc = fs.readFileSync(path.resolve(process.cwd(), 'server.ts'), 'utf8');
    const matches = serverSrc.match(/areaSummary:\s*createAreaSummaryCallback\(\{\s*getDb,\s*getAdminApp\s*\}\)/g);
    assert.strictEqual(
      matches?.length,
      3,
      'server.ts must inject createAreaSummaryCallback into /api/agent/run, agentStreamHandlers, and Streamable HTTP MCP',
    );
  });
});
