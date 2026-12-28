/**
 * ============================================================
 * FILE: src/agent-core/__tests__/osintToolsFailClosedAndBudgetRollback.test.ts
 * PURPOSE:
 *   Verifies that unbacked OSINT tools (env_solar, env_airquality,
 *   gemini_area_summary, neighborhood_profile) fail closed with status
 *   'not-executed' and empty evidence, that serverParcelLookup wires
 *   parcel_lookup to the three-tier CoCT store, that LLM_PLANNER_SYSTEM_PROMPT
 *   matches the fail-closed contract while keeping all 19 tools registered,
 *   and that AgentEngine rolls back BudgetGovernor reservations on tool throw.
 *
 * RESPONSIBILITIES:
 *   - Assert zero fetches and empty evidence for all four unbacked OSINT tools.
 *   - Assert EPSG:4326 bounds and Null-Island [0, 0] rejection across tools.
 *   - Assert createServerParcelLookup resolves by erfNo and lngLat and emits
 *     Tier-1 cct-open-data evidence through parcel_lookup.
 *   - Assert LLM_PLANNER_SYSTEM_PROMPT lists all 19 tools and marks the four
 *     unbacked tools as not executed live inside agent-core.
 *   - Assert BudgetGovernor.rollback restores reserved cents when a tool throws
 *     inside AgentEngine.run.
 *
 * ARCHITECTURE ROLE:
 *   CI-discovered unit test suite (executed by npm run test:discover).
 *
 * KEY ELEMENTS:
 *   - Fail-closed tool tests (env_solar, env_airquality, gemini_area_summary, neighborhood_profile)
 *   - Parcel lookup wiring tests (createServerParcelLookup + createParcelLookupTool)
 *   - Planner prompt alignment tests
 *   - AgentEngine budget rollback tests
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ../loop, ../governor/BudgetGovernor, ../planner/llmPlanner, ../tools/*
 *   - ../../server/agentParcelLookup
 *
 * DATA FLOW:
 *   Input: In-memory mock deps, Cape Town CBD / Cafda Village coordinates
 *   Output: Assertion results via node:test
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created to cover parcelLookup wiring, fail-closed OSINT
 *     tools, planner prompt accuracy, and BudgetGovernor.rollback on throw.
 *
 * AI AGENT NOTES:
 *   - Fully offline: injected fetch throws if unexpectedly called.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { AgentEngine } from '../loop';
import { BudgetGovernor } from '../governor/BudgetGovernor';
import { LLM_PLANNER_SYSTEM_PROMPT } from '../planner/llmPlanner';
import { REGISTERED_TOOL_NAMES, createDefaultRegistry } from '../tools/registry';
import { envSolarTool } from '../tools/envSolar';
import { envAirQualityTool } from '../tools/envAirQuality';
import { geminiAreaSummaryTool } from '../tools/geminiAreaSummary';
import { createNeighborhoodProfileTool } from '../tools/neighborhoodProfile';
import { createParcelLookupTool } from '../tools/parcelLookup';
import { createServerParcelLookup } from '../../server/agentParcelLookup';
import type { AgentEngineDeps, AgentToolContext, CapeWiseTool } from '../types';

const CBD_CENTER: [number, number] = [18.4241, -33.9249];

const baseCtx: AgentToolContext = {
  userId: 'user-test',
  tenantId: 'tenant-test',
  sessionId: 'session-test',
  traceId: 'trace-osint-test',
  budgetRemainingCent: 200,
};

function createNoFetchDeps(): { deps: AgentEngineDeps; getFetchCalls: () => number } {
  let fetchCalls = 0;
  const deps: AgentEngineDeps = {
    fetch: (async () => {
      fetchCalls += 1;
      throw new Error('Unexpected fetch call in fail-closed OSINT tool');
    }) as unknown as typeof fetch,
    now: () => new Date('2026-12-28T00:00:00.000Z'),
    newId: () => 'fixed-id',
  };
  return { deps, getFetchCalls: () => fetchCalls };
}

describe('Unbacked OSINT tools fail closed without fabricated evidence', () => {
  it('env_solar returns status not-executed, endpoint hint, and empty evidence', async () => {
    const res = await envSolarTool.handler({ center: CBD_CENTER }, baseCtx);
    assert.deepEqual(res.evidence, []);
    const payload = (res.content[0] as { type: 'json'; data: Record<string, unknown> }).data;
    assert.equal(payload.status, 'not-executed');
    assert.equal(payload.endpoint, '/api/maps/solar');
  });

  it('env_airquality returns status not-executed, endpoint hint, and empty evidence', async () => {
    const res = await envAirQualityTool.handler({ center: CBD_CENTER }, baseCtx);
    assert.deepEqual(res.evidence, []);
    const payload = (res.content[0] as { type: 'json'; data: Record<string, unknown> }).data;
    assert.equal(payload.status, 'not-executed');
    assert.equal(payload.endpoint, '/api/context/air-quality');
  });

  it('gemini_area_summary returns status not-executed, endpoint hint, and empty evidence', async () => {
    const res = await geminiAreaSummaryTool.handler(
      { center: CBD_CENTER, erfNumber: '1029' },
      baseCtx
    );
    assert.deepEqual(res.evidence, []);
    const payload = (res.content[0] as { type: 'json'; data: Record<string, unknown> }).data;
    assert.equal(payload.status, 'not-executed');
    assert.equal(payload.endpoint, '/api/gemini');
    assert.equal(payload.action, 'areaSummary');
    assert.equal(payload.erfNumber, '1029');
  });

  it('neighborhood_profile makes zero fetches and returns status not-executed with empty evidence', async () => {
    const { deps, getFetchCalls } = createNoFetchDeps();
    const tool = createNeighborhoodProfileTool(deps);

    const res = await tool.handler(
      { center: CBD_CENTER, radiusMeters: 1500, parcelId: 'ERF_1029' },
      baseCtx
    );

    assert.equal(getFetchCalls(), 0, 'neighborhood_profile must not call deps.fetch');
    assert.deepEqual(res.evidence, []);
    const payload = (res.content[0] as { type: 'json'; data: Record<string, unknown> }).data;
    assert.equal(payload.status, 'not-executed');
    assert.equal(payload.endpoint, '/api/places/nearbySearch');
    assert.equal(payload.parcelId, 'ERF_1029');
    assert.equal(payload.radiusMeters, 1500);
  });

  it('all four unbacked tools reject Null-Island [0, 0] and out-of-range coordinates', async () => {
    const { deps } = createNoFetchDeps();
    const neighborhoodTool = createNeighborhoodProfileTool(deps);

    for (const [name, fn] of [
      ['env_solar', async () => envSolarTool.handler({ center: [0, 0] }, baseCtx)],
      ['env_airquality', async () => envAirQualityTool.handler({ center: [0, 0] }, baseCtx)],
      ['gemini_area_summary', async () => geminiAreaSummaryTool.handler({ center: [0, 0] }, baseCtx)],
      ['neighborhood_profile', async () => neighborhoodTool.handler({ center: [0, 0] }, baseCtx)],
    ] as const) {
      await assert.rejects(fn, /Null-Island/i, `${name} must reject Null-Island [0, 0]`);
    }

    for (const [name, fn] of [
      ['env_solar', async () => envSolarTool.handler({ center: [181, -33.9] }, baseCtx)],
      ['env_airquality', async () => envAirQualityTool.handler({ center: [181, -33.9] }, baseCtx)],
      ['gemini_area_summary', async () => geminiAreaSummaryTool.handler({ center: [181, -33.9] }, baseCtx)],
      ['neighborhood_profile', async () => neighborhoodTool.handler({ center: [181, -33.9] }, baseCtx)],
    ] as const) {
      await assert.rejects(fn, /SpatialBoundaryFailure/i, `${name} must reject out-of-range coords`);
    }
  });
});

describe('parcel_lookup server wiring', () => {
  it('resolves parcel by erfNo and lngLat through createServerParcelLookup and emits Tier-1 evidence', async () => {
    const parcelLookup = createServerParcelLookup();
    const { deps } = createNoFetchDeps();
    const tool = createParcelLookupTool({ ...deps, parcelLookup });

    const byErf = await tool.handler({ erfNo: 'ERF 1029' }, baseCtx);
    assert.equal(byErf.evidence.length, 1);
    assert.equal(byErf.evidence[0].tier, 1);
    assert.equal(byErf.evidence[0].source, 'cct-open-data');
    assert.equal(byErf.evidence[0].toolName, 'parcel_lookup');

    const byCoords = await tool.handler({ lngLat: [18.4720, -34.0580] }, baseCtx);
    assert.equal(byCoords.evidence.length, 1);
    assert.equal(byCoords.evidence[0].tier, 1);
    const feature = (byCoords.content[0] as { type: 'json'; data: { type?: string } }).data;
    assert.equal(feature.type, 'Feature');
  });

  it('rejects Null-Island [0, 0] in parcel_lookup', async () => {
    const parcelLookup = createServerParcelLookup();
    const { deps } = createNoFetchDeps();
    const tool = createParcelLookupTool({ ...deps, parcelLookup });

    await assert.rejects(
      async () => tool.handler({ lngLat: [0, 0] }, baseCtx),
      /Null-Island/i
    );
  });
});

describe('Planner system prompt and registry alignment', () => {
  it('keeps all 19 tools registered while marking unbacked tools as not executed live', () => {
    assert.equal(REGISTERED_TOOL_NAMES.size, 19);
    const { deps } = createNoFetchDeps();
    const registry = createDefaultRegistry(deps);
    assert.equal(registry.length, 19);

    for (const toolName of [
      'env_solar',
      'env_airquality',
      'gemini_area_summary',
      'neighborhood_profile',
    ]) {
      assert.ok(REGISTERED_TOOL_NAMES.has(toolName));
      const line = LLM_PLANNER_SYSTEM_PROMPT.split('\n').find((l) =>
        l.includes(`${toolName}:`)
      );
      assert.ok(line, `Expected system prompt entry for ${toolName}`);
      assert.match(line, /Not executed live inside agent-core/i);
    }
  });
});

describe('AgentEngine BudgetGovernor rollback on tool throw', () => {
  it('rolls back reserved cents when a tool handler throws so remaining budget is preserved', async () => {
    const rollbackCalls: number[] = [];
    const originalRollback = BudgetGovernor.prototype.rollback;
    BudgetGovernor.prototype.rollback = function patchedRollback(reservedCent: number) {
      rollbackCalls.push(reservedCent);
      return originalRollback.call(this, reservedCent);
    };

    try {
      let secondToolRan = false;
      const throwingTool: CapeWiseTool = {
        name: 'spatial_buffer',
        description: 'Always throws after reserving 150 cents',
        inputSchema: { type: 'object', properties: {} },
        tier: 'spatial',
        costEstimateCent: 150,
        requiresAuth: false,
        egress: [],
        handler: async () => {
          throw new Error('Synthetic upstream failure');
        },
      };

      const secondTool: CapeWiseTool = {
        name: 'cct_parcels',
        description: 'Requires 150 cents to prove reservation was rolled back',
        inputSchema: { type: 'object', properties: {} },
        tier: 'spatial',
        costEstimateCent: 150,
        requiresAuth: false,
        egress: [],
        handler: async () => {
          secondToolRan = true;
          return {
            content: [{ type: 'text', text: 'Recovered step' }],
            evidence: [],
          };
        },
      };

      const compileTool: CapeWiseTool = {
        name: 'evidence_compile',
        description: 'Terminal step',
        inputSchema: { type: 'object', properties: {} },
        tier: 'evidence',
        costEstimateCent: 0,
        requiresAuth: false,
        egress: [],
        handler: async () => ({
          content: [{ type: 'json', data: { items: [] } }],
          evidence: [],
        }),
      };

      const { deps } = createNoFetchDeps();
      const engine = new AgentEngine([throwingTool, secondTool, compileTool], deps);

      // Deterministic planner for 'parcels within 500m' plans spatial_buffer -> cct_parcels -> ...
      // Give 200 cents total: if step 1 (150c) leaked its reservation on throw, only 50c would
      // remain and any subsequent 150c step (or remaining budget check) would fail.
      const run = await engine.run(
        { query: 'zoning at this point', center: CBD_CENTER },
        { ...baseCtx, budgetRemainingCent: 150 }
      );

      // For 'zoning at this point', deterministic planner runs cct_zoning -> evidence_compile.
      // Let's also explicitly test a 2-step plan where step 1 throws and step 2 needs the rolled-back budget.
      assert.equal(run.totalCostCent, 0);

      const throwingZoning: CapeWiseTool = {
        name: 'cct_zoning',
        description: 'Throws after reserving 120 cents',
        inputSchema: { type: 'object', properties: {} },
        tier: 'spatial',
        costEstimateCent: 120,
        requiresAuth: false,
        egress: [],
        handler: async () => {
          throw new Error('Upstream zoning timeout');
        },
      };
      const costlyCompile: CapeWiseTool = {
        name: 'evidence_compile',
        description: 'Needs 120 cents to run after step 1 rollback',
        inputSchema: { type: 'object', properties: {} },
        tier: 'evidence',
        costEstimateCent: 120,
        requiresAuth: false,
        egress: [],
        handler: async () => {
          secondToolRan = true;
          return {
            content: [{ type: 'text', text: 'Compiled after rollback' }],
            evidence: [],
          };
        },
      };

      const rollbackEngine = new AgentEngine([throwingZoning, costlyCompile], deps);
      const rollbackRun = await rollbackEngine.run(
        { query: 'what is the zoning at this point', center: CBD_CENTER },
        { ...baseCtx, budgetRemainingCent: 150 }
      );

      assert.ok(rollbackCalls.includes(120), 'BudgetGovernor.rollback must be called with 120 cents');
      assert.equal(secondToolRan, true, 'Second step must execute using rolled-back budget');
      assert.equal(rollbackRun.totalCostCent, 120, 'Only the committed second step should be charged');
      assert.ok(rollbackRun.badges.includes('partial'));
      assert.equal(rollbackRun.badges.includes('budget-limited'), false);
    } finally {
      BudgetGovernor.prototype.rollback = originalRollback;
    }
  });
});
