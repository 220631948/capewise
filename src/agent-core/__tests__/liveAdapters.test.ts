import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  createDefaultRegistry,
  findTool,
  getWiredToolNames,
  buildPlannerSystemPrompt,
  validateDagPlan,
  type AgentEngineDeps,
  type AgentToolContext,
} from '../index.ts';
import { createEnvAirQualityTool } from '../tools/envAirQuality.ts';
import { createEnvSolarTool } from '../tools/envSolar.ts';
import { createGeminiAreaSummaryTool } from '../tools/geminiAreaSummary.ts';
import { createNeighborhoodProfileTool } from '../tools/neighborhoodProfile.ts';

function makeCtx(overrides: Partial<AgentToolContext> = {}): AgentToolContext {
  return {
    userId: 'user-1',
    tenantId: 'tenant-alpha',
    sessionId: 'sess-1',
    traceId: 'trace-123',
    budgetRemainingCent: 200,
    ...overrides,
  };
}

function makeBaseDeps(overrides: Partial<AgentEngineDeps> = {}): AgentEngineDeps {
  return {
    fetch: (async () => new Response('{}', { status: 200 })) as unknown as typeof fetch,
    now: () => new Date('2026-12-29T12:00:00.000Z'),
    newId: () => 'ev-id-1',
    resolveHost: async () => [{ address: '104.18.2.3', family: 4 }],
    ...overrides,
  };
}

describe('Live adapter execution & fail-closed contracts', () => {
  it('env_airquality executes live Open-Meteo query via egress-guarded deps.fetch when airQualityLookup is absent', async () => {
    const requestedUrls: string[] = [];
    const deps = makeBaseDeps({
      fetch: (async (input: RequestInfo | URL) => {
        requestedUrls.push(String(input));
        return new Response(
          JSON.stringify({
            current: {
              time: '2026-12-29T12:00',
              us_aqi: 24,
              pm2_5: 6.2,
              pm10: 14.1,
              nitrogen_dioxide: 8.5,
              ozone: 42.0,
              sulphur_dioxide: 2.1,
              carbon_monoxide: 180.0,
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }) as unknown as typeof fetch,
    });

    const registry = createDefaultRegistry(deps);
    const aqTool = findTool(registry, 'env_airquality');
    const result = await aqTool.handler({ center: [18.4241, -33.9249] }, makeCtx());

    assert.equal(requestedUrls.length, 1);
    assert.ok(requestedUrls[0].startsWith('https://air-quality-api.open-meteo.com/v1/air-quality?'));
    assert.equal(result.evidence.length, 1);
    assert.equal(result.evidence[0].tier, 1);
    assert.equal(result.evidence[0].source, 'open-meteo-air-quality');
    const json = result.content.find((c) => c.type === 'json');
    assert.ok(json && json.type === 'json');
    assert.equal((json.data as { status?: string }).status, 'available');
    assert.equal((json.data as { current?: { usAqi?: number } }).current?.usAqi, 24);
  });

  it('env_airquality fails closed with status unavailable and empty evidence on upstream failure', async () => {
    const tool = createEnvAirQualityTool(
      makeBaseDeps({
        fetch: (async () => new Response('upstream error', { status: 503 })) as unknown as typeof fetch,
      })
    );
    const result = await tool.handler({ center: [18.4241, -33.9249] }, makeCtx());
    assert.deepEqual(result.evidence, []);
    const json = result.content.find((c) => c.type === 'json');
    assert.ok(json && json.type === 'json');
    assert.equal((json.data as { status?: string }).status, 'unavailable');
  });

  it('env_airquality uses injected airQualityLookup and propagates AbortError', async () => {
    const controller = new AbortController();
    let seenSignal: AbortSignal | undefined;
    const tool = createEnvAirQualityTool(
      makeBaseDeps({
        airQualityLookup: async (_input, ctx) => {
          seenSignal = ctx.signal;
          const err = new Error('aborted');
          err.name = 'AbortError';
          throw err;
        },
      })
    );
    controller.abort();
    await assert.rejects(
      async () => tool.handler({ center: [18.4241, -33.9249] }, makeCtx({ signal: controller.signal })),
      /aborted/
    );
    assert.equal(seenSignal, controller.signal);
  });

  it('env_solar emits Tier-1 evidence only on live available solarLookup response and fails closed otherwise', async () => {
    let seenTenant = '';
    let seenTrace = '';
    const liveTool = createEnvSolarTool(
      makeBaseDeps({
        solarLookup: async (input, ctx) => {
          seenTenant = ctx.tenantId;
          seenTrace = ctx.traceId;
          return {
            status: 'available',
            provider: 'google-solar',
            center: input.center,
            cached: false,
            retrievedAt: '2026-12-29T12:00:00.000Z',
            summary: {
              maxArrayPanelsCount: 28,
              maxArrayAreaMeters2: 52.4,
              maxSunshineHoursPerYear: 1842,
              carbonOffsetFactorKgPerMwh: 928,
              wholeRoofAreaMeters2: 145,
              imageryQuality: 'HIGH',
            },
          };
        },
      })
    );

    const liveRes = await liveTool.handler({ center: [18.4241, -33.9249] }, makeCtx());
    assert.equal(seenTenant, 'tenant-alpha');
    assert.equal(seenTrace, 'trace-123');
    assert.equal(liveRes.evidence.length, 1);
    assert.equal(liveRes.evidence[0].tier, 1);
    assert.equal(liveRes.evidence[0].source, 'google-solar-api');

    const unavailableTool = createEnvSolarTool(
      makeBaseDeps({
        solarLookup: async (input) => ({
          status: 'unavailable',
          provider: 'google-solar',
          center: input.center,
          retrievedAt: '2026-12-29T12:00:00.000Z',
          reason: 'provider-404',
          message: 'No solar coverage',
        }),
      })
    );
    const unavailableRes = await unavailableTool.handler({ center: [18.4241, -33.9249] }, makeCtx());
    assert.deepEqual(unavailableRes.evidence, []);
    const json = unavailableRes.content.find((c) => c.type === 'json');
    assert.ok(json && json.type === 'json');
    assert.equal((json.data as { status?: string }).status, 'unavailable');
  });

  it('gemini_area_summary emits Tier-2 evidence only on verified synthesis and fails closed on quota-exceeded or fallback', async () => {
    const liveTool = createGeminiAreaSummaryTool(
      makeBaseDeps({
        areaSummary: async (input, ctx) => {
          assert.equal(ctx.tenantId, 'tenant-alpha');
          assert.equal(ctx.traceId, 'trace-123');
          return {
            status: 'available',
            center: input.center,
            facts: 'Parcel 1042 in Retreat is zoned SR1.',
            interpretation: 'Residential density aligns with DMS SR1 envelope.',
            unavailable: [],
            evidenceTable: [
              { claim: 'Zoning SR1', tier: 1, sourceId: 'zoning', tag: 'verified' },
            ],
            evidenceHash: 'abc123def456',
            model: 'gemini-3-flash-preview',
            cached: false,
            fallback: false,
            quarantined: false,
            generatedAt: '2026-12-29T12:00:00.000Z',
          };
        },
      })
    );

    const liveRes = await liveTool.handler(
      { center: [18.4241, -33.9249], erfNumber: '1042' },
      makeCtx()
    );
    assert.equal(liveRes.evidence.length, 1);
    assert.equal(liveRes.evidence[0].tier, 2);
    assert.equal(liveRes.evidence[0].source, 'gemini-area-summary');

    const quotaTool = createGeminiAreaSummaryTool(
      makeBaseDeps({
        areaSummary: async (input) => ({
          status: 'quota-exceeded',
          center: input.center,
          generatedAt: '2026-12-29T12:00:00.000Z',
          reason: 'tenant-daily-quota-exceeded',
          quotaUsed: 50,
          quotaLimit: 50,
        }),
      })
    );
    const quotaRes = await quotaTool.handler({ center: [18.4241, -33.9249] }, makeCtx());
    assert.deepEqual(quotaRes.evidence, []);
    const quotaJson = quotaRes.content.find((c) => c.type === 'json');
    assert.ok(quotaJson && quotaJson.type === 'json');
    assert.equal((quotaJson.data as { status?: string }).status, 'quota-exceeded');

    const quarantinedTool = createGeminiAreaSummaryTool(
      makeBaseDeps({
        areaSummary: async (input) => ({
          status: 'available',
          center: input.center,
          quarantined: true,
          fallback: true,
          generatedAt: '2026-12-29T12:00:00.000Z',
          reason: 'citation-quarantined',
        }),
      })
    );
    const quarantinedRes = await quarantinedTool.handler({ center: [18.4241, -33.9249] }, makeCtx());
    assert.deepEqual(quarantinedRes.evidence, []);
    const quarantinedJson = quarantinedRes.content.find((c) => c.type === 'json');
    assert.ok(quarantinedJson && quarantinedJson.type === 'json');
    assert.equal((quarantinedJson.data as { status?: string }).status, 'unavailable');
  });

  it('neighborhood_profile returns unavailable with empty evidence when unwired or failing and propagates AbortError', async () => {
    const unwiredTool = createNeighborhoodProfileTool(makeBaseDeps());
    const unwiredRes = await unwiredTool.handler(
      { center: [18.4241, -33.9249], radiusMeters: 1500 },
      makeCtx()
    );
    assert.deepEqual(unwiredRes.evidence, []);
    const unwiredJson = unwiredRes.content.find((c) => c.type === 'json');
    assert.ok(unwiredJson && unwiredJson.type === 'json');
    assert.equal((unwiredJson.data as { status?: string }).status, 'unavailable');

    const controller = new AbortController();
    controller.abort();
    const abortTool = createNeighborhoodProfileTool(
      makeBaseDeps({
        neighborhoodLookup: async () => {
          const err = new Error('cancelled');
          err.name = 'AbortError';
          throw err;
        },
      })
    );
    await assert.rejects(
      async () =>
        abortTool.handler(
          { center: [18.4241, -33.9249], radiusMeters: 1500 },
          makeCtx({ signal: controller.signal })
        ),
      /cancelled/
    );
  });
});

describe('Planner readiness gating for non-server runtimes', () => {
  it('omits unwired optional tools from getWiredToolNames, buildPlannerSystemPrompt, and validateDagPlan', () => {
    const minimalDeps = makeBaseDeps();
    const wiredNames = getWiredToolNames(minimalDeps);

    for (const unwired of [
      'parcel_lookup',
      'neighborhood_profile',
      'env_solar',
      'gemini_area_summary',
    ]) {
      assert.equal(wiredNames.has(unwired), false, `${unwired} must not be in wiredNames`);
    }
    assert.equal(wiredNames.has('env_airquality'), true);

    const prompt = buildPlannerSystemPrompt(wiredNames);
    assert.ok(!prompt.includes('parcel_lookup:'));
    assert.ok(!prompt.includes('neighborhood_profile:'));
    assert.ok(!prompt.includes('env_solar:'));
    assert.ok(!prompt.includes('gemini_area_summary:'));
    assert.ok(prompt.includes('env_airquality:'));

    const planCheck = validateDagPlan(
      {
        query: 'check solar potential',
        steps: [
          {
            stepId: 's1',
            toolName: 'env_solar',
            input: { center: [18.4241, -33.9249] },
            rationale: 'check solar',
          },
        ],
      },
      wiredNames
    );
    assert.equal(planCheck.valid, false);
    assert.match(planCheck.error ?? '', /env_solar/);
  });
});
