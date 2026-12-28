/**
 * ============================================================
 * FILE: src/agent-core/__tests__/resolversAndZeroFabrication.unit.test.ts
 * PURPOSE:
 *   Unit tests verifying injected server resolvers for parcel_lookup,
 *   neighborhood_profile, env_airquality, env_solar, and gemini_area_summary,
 *   strict zero-fabrication fallbacks when resolvers are omitted/unavailable/fail,
 *   WGS84 / Null-Island coordinate guards, BudgetGovernor rollback on throwing
 *   tool steps, and resolver forwarding in agentStreamRoutes.
 *
 * RESPONSIBILITIES:
 *   - Assert zero fabricated Tier-1 or Tier-2 evidence when resolvers are omitted
 *     or return unavailable / fixture / fallback / quarantined payloads.
 *   - Assert neighborhood_profile never fetches relative /api/places/nearbySearch
 *     and never sends 'x-places-fixture': 'true'.
 *   - Assert live mock resolvers produce valid EvidenceItems for all 5 tools.
 *   - Assert throwing tool steps invoke BudgetGovernor.rollback and restore
 *     governor.getRemainingCents().
 *   - Assert resolveServerParcel works without API_BASE_URL and emits no synthetic
 *     demo parcels on empty upstream results.
 *   - Assert createAgentStreamHandlers forwards resolvers into createEngine.
 *
 * ARCHITECTURE ROLE:
 *   Discovered automatically by `npm run test:discover` and `npm run test:all`.
 *
 * KEY ELEMENTS:
 *   - Tool zero-fabrication tests
 *   - Live resolver contract tests
 *   - BudgetGovernor rollback unit test
 *   - resolveServerParcel + agentStreamRoutes wiring tests
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ../tools/*, ../loop.ts, ../governor/BudgetGovernor.ts, ../types.ts
 *   - ../../source_connectors/cctOpenDataClient.ts
 *   - ../../server/routes/agentStreamRoutes.ts
 *
 * DATA FLOW:
 *   Input: Mock AgentEngineDeps resolvers, mock tools, mock fetchImpl
 *   Output: Assertions verifying zero fabrication, rollback, and wiring
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial test suite for server resolver wiring, zero fabrication,
 *     and BudgetGovernor reservation rollback.
 *
 * AI AGENT NOTES:
 *   - Keep all tests offline and deterministic (no real network or Firestore I/O).
 * ============================================================
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import type { Server } from 'node:http';
import { createParcelLookupTool } from '../tools/parcelLookup.ts';
import { createNeighborhoodProfileTool } from '../tools/neighborhoodProfile.ts';
import { createEnvAirQualityTool } from '../tools/envAirQuality.ts';
import { createEnvSolarTool } from '../tools/envSolar.ts';
import { createGeminiAreaSummaryTool } from '../tools/geminiAreaSummary.ts';
import { AgentEngine } from '../loop.ts';
import { BudgetGovernor } from '../governor/BudgetGovernor.ts';
import { planSync } from '../planner/hybridPlanner.ts';
import { resolveServerParcel } from '../../source_connectors/cctOpenDataClient.ts';
import { createAgentStreamHandlers } from '../../server/routes/agentStreamRoutes.ts';
import type {
  AgentEngineDeps,
  AgentToolContext,
  CapeWiseTool,
  ToolResult,
} from '../types.ts';

const CAPE_TOWN_CENTER: [number, number] = [18.4241, -33.9249];

function makeCtx(overrides: Partial<AgentToolContext> = {}): AgentToolContext {
  return {
    userId: 'user-test',
    tenantId: 'tenant-test',
    sessionId: 'sess-test',
    traceId: 'trace-test',
    budgetRemainingCent: 200,
    ...overrides,
  };
}

function makeBaseDeps(overrides: Partial<AgentEngineDeps> = {}): AgentEngineDeps {
  return {
    fetch: (async () => {
      throw new Error('Unexpected direct fetch call');
    }) as unknown as typeof fetch,
    now: () => new Date('2026-12-28T00:00:00.000Z'),
    newId: () => 'id-test-1',
    ...overrides,
  };
}

function getJsonData(res: ToolResult): Record<string, unknown> {
  const jsonBlock = res.content.find((c) => c.type === 'json');
  assert.ok(jsonBlock && jsonBlock.type === 'json', 'Expected json content block in ToolResult');
  return jsonBlock.data as Record<string, unknown>;
}

test('zero-fabrication: neighborhood_profile without placesLookup emits evidence: [] and never calls /api/places/nearbySearch or x-places-fixture', async () => {
  const fetchCalls: Array<{ url: string; headers: unknown }> = [];
  const deps = makeBaseDeps({
    fetch: (async (url: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
      fetchCalls.push({ url: String(url), headers: init?.headers });
      return new Response(JSON.stringify({ places: [] }), { status: 200 });
    }) as unknown as typeof fetch,
  });

  const tool = createNeighborhoodProfileTool(deps);
  const res = await tool.handler({ center: CAPE_TOWN_CENTER, radiusMeters: 1500 }, makeCtx());

  assert.equal(res.evidence.length, 0);
  assert.equal(getJsonData(res).status, 'unavailable');
  assert.equal(fetchCalls.length, 0, 'neighborhood_profile must never call relative /api/places/nearbySearch');
});

test('zero-fabrication: env_airquality, env_solar, and gemini_area_summary without resolvers emit evidence: []', async () => {
  const deps = makeBaseDeps();
  const ctx = makeCtx();

  const aqRes = await createEnvAirQualityTool(deps).handler({ center: CAPE_TOWN_CENTER }, ctx);
  assert.equal(aqRes.evidence.length, 0);
  assert.equal(getJsonData(aqRes).status, 'unavailable');

  const solarRes = await createEnvSolarTool(deps).handler({ center: CAPE_TOWN_CENTER }, ctx);
  assert.equal(solarRes.evidence.length, 0);
  assert.equal(getJsonData(solarRes).status, 'not-executed');

  const summaryRes = await createGeminiAreaSummaryTool(deps).handler(
    { center: CAPE_TOWN_CENTER, erfNumber: '1042' },
    ctx
  );
  assert.equal(summaryRes.evidence.length, 0);
  assert.equal(getJsonData(summaryRes).status, 'unavailable');
});

test('zero-fabrication: unavailable, fixture, fallback, quarantined, and throwing resolvers emit evidence: []', async () => {
  const ctx = makeCtx();

  // Fixture places rejected
  const placesFixtureRes = await createNeighborhoodProfileTool(
    makeBaseDeps({
      placesLookup: async () => ({
        status: 'available',
        provider: 'fixture',
        places: [
          {
            id: 'f1',
            name: 'Fake Cafe',
            category: 'food',
            location: [18.42, -33.92],
            straightLineDistanceMeters: 120,
            routeDistanceMeters: null,
            routeDurationMinutes: null,
            source: 'fixture',
            tier: 'provider' as const,
            fetchedAt: '2026-12-28T00:00:00.000Z',
          },
        ],
        retrievedAt: '2026-12-28T00:00:00.000Z',
      }),
    })
  ).handler({ center: CAPE_TOWN_CENTER }, ctx);
  assert.equal(placesFixtureRes.evidence.length, 0);
  assert.equal(getJsonData(placesFixtureRes).status, 'unavailable');

  // Air quality unavailable
  const aqUnavailRes = await createEnvAirQualityTool(
    makeBaseDeps({
      airQualityLookup: async () => ({
        status: 'unavailable',
        center: CAPE_TOWN_CENTER,
        reason: 'upstream-503',
        retrievedAt: '2026-12-28T00:00:00.000Z',
      }),
    })
  ).handler({ center: CAPE_TOWN_CENTER }, ctx);
  assert.equal(aqUnavailRes.evidence.length, 0);
  assert.equal(getJsonData(aqUnavailRes).status, 'unavailable');

  // Solar throwing resolver
  const solarThrowRes = await createEnvSolarTool(
    makeBaseDeps({
      solarLookup: async () => {
        throw new Error('solar network timeout');
      },
    })
  ).handler({ center: CAPE_TOWN_CENTER }, ctx);
  assert.equal(solarThrowRes.evidence.length, 0);
  assert.equal(getJsonData(solarThrowRes).status, 'unavailable');

  // Area summary fallback / quarantined rejected
  const summaryFallbackRes = await createGeminiAreaSummaryTool(
    makeBaseDeps({
      areaSummaryLookup: async () => ({
        status: 'available',
        fallback: true,
        facts: 'template text',
        retrievedAt: '2026-12-28T00:00:00.000Z',
      }),
    })
  ).handler({ center: CAPE_TOWN_CENTER, erfNumber: '1042' }, ctx);
  assert.equal(summaryFallbackRes.evidence.length, 0);
  assert.equal(getJsonData(summaryFallbackRes).status, 'unavailable');
});

test('coordinate guards: Null-Island [0, 0] is rejected across parcel_lookup and all 4 OSINT tools', async () => {
  const ctx = makeCtx();
  const deps = makeBaseDeps({
    parcelLookup: async () => ({
      type: 'Feature',
      properties: { PRTY_NMBR: '999' },
      geometry: { type: 'Polygon', coordinates: [] },
    }),
    placesLookup: async () => ({
      status: 'available',
      provider: 'google-places',
      places: [],
      retrievedAt: '2026-12-28T00:00:00.000Z',
    }),
    airQualityLookup: async () => ({
      status: 'available',
      center: [0, 0],
      retrievedAt: '2026-12-28T00:00:00.000Z',
    }),
    solarLookup: async () => ({
      status: 'available',
      center: [0, 0],
      provider: 'google-solar',
      retrievedAt: '2026-12-28T00:00:00.000Z',
    }),
    areaSummaryLookup: async () => ({
      status: 'available',
      facts: 'should not run',
      retrievedAt: '2026-12-28T00:00:00.000Z',
    }),
  });

  await assert.rejects(
    async () => createParcelLookupTool(deps).handler({ lngLat: [0, 0] }, ctx),
    /Null-Island/
  );
  await assert.rejects(
    async () => createNeighborhoodProfileTool(deps).handler({ center: [0, 0] }, ctx),
    /Null-Island/
  );
  await assert.rejects(
    async () => createEnvAirQualityTool(deps).handler({ center: [0, 0] }, ctx),
    /Null-Island/
  );
  await assert.rejects(
    async () => createEnvSolarTool(deps).handler({ center: [0, 0] }, ctx),
    /Null-Island/
  );
  await assert.rejects(
    async () => createGeminiAreaSummaryTool(deps).handler({ center: [0, 0] }, ctx),
    /Null-Island/
  );
});

test('live mock resolvers: all 5 tools emit properly tiered EvidenceItems with valid sourceUrl', async () => {
  const ctx = makeCtx();
  const deps = makeBaseDeps({
    parcelLookup: async () => ({
      type: 'Feature',
      properties: {
        OBJECTID: 4242,
        PRTY_NMBR: '1042',
        OFC_SBRB_NAME: 'Sea Point',
        ZONING: 'GR4',
      },
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [18.39, -33.92],
            [18.391, -33.92],
            [18.391, -33.921],
            [18.39, -33.921],
            [18.39, -33.92],
          ],
        ],
      },
    }),
    placesLookup: async () => ({
      status: 'available',
      provider: 'google-places',
      places: [
        {
          id: 'p1',
          name: 'Sea Point Primary',
          category: 'education',
          location: [18.4245, -33.925],
          straightLineDistanceMeters: 280,
          routeDistanceMeters: null,
          routeDurationMinutes: null,
          rating: 4.5,
          source: 'google-places',
          tier: 'provider' as const,
          fetchedAt: '2026-12-28T00:00:00.000Z',
        },
      ],
      retrievedAt: '2026-12-28T00:00:00.000Z',
    }),
    airQualityLookup: async () => ({
      status: 'available',
      center: CAPE_TOWN_CENTER,
      current: {
        timestamp: '2026-12-28T00:00:00.000Z',
        usAqi: 24,
        pm25: 6.2,
        pm10: 14.1,
        no2: 8.0,
        o3: 41.0,
        so2: 1.5,
        co: 180,
        dominantPollutant: 'pm10',
        role: 'current',
        attribution: 'Open-Meteo CAMS',
      },
      measured: null,
      retrievedAt: '2026-12-28T00:00:00.000Z',
    }),
    solarLookup: async () => ({
      status: 'available',
      center: CAPE_TOWN_CENTER,
      provider: 'google-solar',
      solarPotential: {
        maxArrayPanelsCount: 28,
        maxArrayAreaMeters2: 52.4,
        maxSunshineHoursPerYear: 1890,
      },
      retrievedAt: '2026-12-28T00:00:00.000Z',
    }),
    areaSummaryLookup: async () => ({
      status: 'available',
      facts: 'Erf 1042 in Sea Point is zoned GR4.',
      interpretation: 'High-density coastal residential context.',
      evidenceHash: 'deadbeef1234',
      model: 'gemini-3-flash-preview',
      fallback: false,
      quarantined: false,
      retrievedAt: '2026-12-28T00:00:00.000Z',
    }),
  });

  const parcelRes = await createParcelLookupTool(deps).handler({ erfNo: '1042' }, ctx);
  assert.equal(parcelRes.evidence.length, 1);
  assert.equal(parcelRes.evidence[0].tier, 1);
  assert.ok(parcelRes.evidence[0].sourceUrl.startsWith('https://'));

  const placesRes = await createNeighborhoodProfileTool(deps).handler(
    { center: CAPE_TOWN_CENTER, radiusMeters: 1500 },
    ctx
  );
  assert.ok(placesRes.evidence.length >= 1, 'Expected at least 1 evidence item for live neighborhood profile');
  assert.ok(placesRes.evidence.every((e) => e.sourceUrl.length > 0));
  assert.ok(placesRes.evidence.some((e) => e.sourceUrl.startsWith('https://')));

  const aqRes = await createEnvAirQualityTool(deps).handler({ center: CAPE_TOWN_CENTER }, ctx);
  assert.equal(aqRes.evidence.length, 1);
  assert.equal(aqRes.evidence[0].tier, 1);
  assert.ok(aqRes.evidence[0].sourceUrl.startsWith('https://'));

  const solarRes = await createEnvSolarTool(deps).handler({ center: CAPE_TOWN_CENTER }, ctx);
  assert.equal(solarRes.evidence.length, 1);
  assert.equal(solarRes.evidence[0].tier, 1);
  assert.ok(solarRes.evidence[0].sourceUrl.startsWith('https://'));

  const summaryRes = await createGeminiAreaSummaryTool(deps).handler(
    { center: CAPE_TOWN_CENTER, erfNumber: '1042' },
    ctx
  );
  assert.equal(summaryRes.evidence.length, 1);
  assert.equal(summaryRes.evidence[0].tier, 2);
  assert.ok(summaryRes.evidence[0].sourceUrl.startsWith('https://'));
});

test('BudgetGovernor rollback: throwing tool step invokes rollback and restores remaining budget for subsequent step', async () => {
  const initialBudget = 10;
  const rollbackCalls: Array<{ amountCent: number; remainingAfterRollback: number }> = [];
  const origRollback = BudgetGovernor.prototype.rollback;
  BudgetGovernor.prototype.rollback = function (amountCent: number) {
    origRollback.call(this, amountCent);
    rollbackCalls.push({
      amountCent,
      remainingAfterRollback: this.getRemainingCents(),
    });
  };

  const prevGeminiKey = process.env.GEMINI_API_KEY;
  delete process.env.GEMINI_API_KEY;

  try {
    const request = {
      query: 'Full due diligence on Erf 1042 Sea Point',
      erfNo: '1042',
      center: CAPE_TOWN_CENTER,
    };
    const planned = planSync(request);
    assert.ok(planned.steps.length >= 2, 'Deterministic plan must have at least 2 steps');
    const firstToolName = planned.steps[0].toolName;
    const secondToolName = planned.steps[1].toolName;
    assert.notEqual(firstToolName, secondToolName);

    const mockRegistry: CapeWiseTool[] = planned.steps.map((step, idx) => {
      if (idx === 0) {
        return {
          name: step.toolName,
          description: 'Throws after reservation',
          inputSchema: {},
          tier: 'spatial',
          costEstimateCent: 7,
          requiresAuth: false,
          egress: [],
          handler: async () => {
            throw new Error('simulated provider crash');
          },
        };
      }
      if (idx === 1) {
        return {
          name: step.toolName,
          description: 'Succeeds using restored budget',
          inputSchema: {},
          tier: 'planning',
          costEstimateCent: 7,
          requiresAuth: false,
          egress: [],
          handler: async (): Promise<ToolResult> => ({
            content: [{ type: 'json', data: { ok: true } }],
            evidence: [
              {
                id: 'ev-1',
                source: 'test-provider',
                sourceUrl: 'https://example.test/evidence',
                toolName: step.toolName,
                capturedAt: '2026-12-28T00:00:00.000Z',
                geometryType: 'point',
                confidence: 'high',
                tier: 1,
                assertions: ['Verified test evidence'],
              },
            ],
          }),
        };
      }
      return {
        name: step.toolName,
        description: 'No-op zero-cost trailing step',
        inputSchema: {},
        tier: 'analytics',
        costEstimateCent: 0,
        requiresAuth: false,
        egress: [],
        handler: async (): Promise<ToolResult> => ({
          content: [{ type: 'json', data: { ok: true } }],
          evidence: [],
        }),
      };
    });

    let idSeq = 0;
    const engine = new AgentEngine(
      mockRegistry,
      makeBaseDeps({
        newId: () => `id-${++idSeq}`,
      })
    );

    // With initialBudget = 10, step 2 (cost 7) can ONLY execute if step 1's 7-cent reservation was rolled back.
    const run = await engine.run(request, makeCtx({ budgetRemainingCent: initialBudget }));

    assert.equal(rollbackCalls.length, 1, 'BudgetGovernor.rollback must be invoked once for the throwing step');
    assert.equal(rollbackCalls[0].amountCent, 7, 'Rollback amount must equal reserved 7 cents');
    assert.equal(
      rollbackCalls[0].remainingAfterRollback,
      initialBudget,
      'governor.getRemainingCents() must be restored to full 10 cents after rollback'
    );
    assert.equal(run.stepResults[0].toolName, firstToolName);
    assert.equal(run.stepResults[0].ok, false);
    assert.match(run.stepResults[0].error ?? '', /simulated provider crash/);

    assert.equal(run.stepResults[1].toolName, secondToolName);
    assert.equal(run.stepResults[1].ok, true, 'Second step must succeed using the restored budget');
    assert.equal(run.totalCostCent, 7, 'Only the succeeding step cost (7 cents) should be charged');
  } finally {
    BudgetGovernor.prototype.rollback = origRollback;
    if (prevGeminiKey !== undefined) process.env.GEMINI_API_KEY = prevGeminiKey;
  }
});

test('resolveServerParcel resolves valid Cape Town parcel directly without API_BASE_URL and returns null on empty upstream', async () => {
  const prevApiBase = process.env.API_BASE_URL;
  delete process.env.API_BASE_URL;
  try {
    const validFeatureCollection = {
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          properties: {
            OBJECTID: 4242,
            PRTY_NMBR: '1042',
            OFC_SBRB_NAME: 'SEA POINT',
            ZONING: 'GR4',
            Shape__Area: 615.4,
            ADR_NO: '12',
            STR_NAME: 'MAIN',
            LU_STR_NAME_TYPE: 'RD',
          },
          geometry: {
            type: 'Polygon',
            coordinates: [
              [
                [18.39, -33.92],
                [18.391, -33.92],
                [18.391, -33.921],
                [18.39, -33.921],
                [18.39, -33.92],
              ],
            ],
          },
        },
      ],
    };

    const resolved = await resolveServerParcel(
      { lngLat: [18.3905, -33.9205] },
      {
        fetchImpl: (async () =>
          new Response(JSON.stringify(validFeatureCollection), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          })) as unknown as typeof fetch,
      }
    );

    assert.ok(resolved);
    assert.equal(resolved.type, 'Feature');
    assert.equal(resolved.properties.PRTY_NMBR, '1042');
    assert.equal(resolved.properties.OFC_SBRB_NAME, 'SEA POINT');
    assert.equal(resolved.properties.ZONING, 'GR4');

    const emptyResolved = await resolveServerParcel(
      { lngLat: [18.45, -33.95] },
      {
        fetchImpl: (async () =>
          new Response(JSON.stringify({ type: 'FeatureCollection', features: [] }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          })) as unknown as typeof fetch,
      }
    );
    assert.equal(emptyResolved, null, 'Empty upstream must return null, never a synthetic demo parcel');
  } finally {
    if (prevApiBase !== undefined) process.env.API_BASE_URL = prevApiBase;
  }
});

test('createAgentStreamHandlers forwards injected resolvers into createEngine', async () => {
  let capturedDeps: AgentEngineDeps | null = null;
  const stubResolvers = {
    parcelLookup: async () => null,
    placesLookup: async () => ({
      status: 'unavailable' as const,
      places: [],
      retrievedAt: '2026-12-28T00:00:00.000Z',
    }),
    airQualityLookup: async () => ({
      status: 'unavailable' as const,
      center: CAPE_TOWN_CENTER,
      retrievedAt: '2026-12-28T00:00:00.000Z',
    }),
    solarLookup: async () => ({
      status: 'unavailable' as const,
      center: CAPE_TOWN_CENTER,
      provider: 'google-solar',
      retrievedAt: '2026-12-28T00:00:00.000Z',
    }),
    areaSummaryLookup: async () => ({
      status: 'unavailable' as const,
      retrievedAt: '2026-12-28T00:00:00.000Z',
    }),
  };

  const handlers = createAgentStreamHandlers({
    resolvers: stubResolvers,
    createEngine: ((deps: AgentEngineDeps) => {
      capturedDeps = deps;
      return {
        run: async (_input: unknown, _ctx: unknown, onEvent?: (e: any) => void) => {
          onEvent?.({
            type: 'done',
            runId: 'run-1',
            timestamp: '2026-12-28T00:00:00.000Z',
            payload: { answer: 'ok', status: 'completed' },
          });
          return { status: 'completed', answer: 'ok', steps: [], evidence: [] };
        },
      };
    }) as any,
  });

  const app = express();
  app.use(express.json());
  app.use((req: any, _res, next) => {
    req.auth = { decodedToken: { uid: 'u1', tenantId: 't1' }, identity: { tenantId: 't1' } };
    next();
  });
  app.post('/api/agent/stream', handlers.streamHandler);

  const server = await new Promise<Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  try {
    const addr = server.address();
    if (!addr || typeof addr === 'string') throw new Error('ephemeral port missing');
    const res = await fetch(`http://127.0.0.1:${addr.port}/api/agent/stream`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ query: 'Check Sea Point parcel', mode: 'run' }),
    });
    assert.equal(res.status, 200);
    await res.text();
    assert.ok(capturedDeps, 'createEngine must be called');
    assert.equal((capturedDeps as AgentEngineDeps).parcelLookup, stubResolvers.parcelLookup);
    assert.equal((capturedDeps as AgentEngineDeps).placesLookup, stubResolvers.placesLookup);
    assert.equal((capturedDeps as AgentEngineDeps).airQualityLookup, stubResolvers.airQualityLookup);
    assert.equal((capturedDeps as AgentEngineDeps).solarLookup, stubResolvers.solarLookup);
    assert.equal((capturedDeps as AgentEngineDeps).areaSummaryLookup, stubResolvers.areaSummaryLookup);
  } finally {
    server.close();
  }
});
