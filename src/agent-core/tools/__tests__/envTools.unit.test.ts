/**
 * ============================================================
 * FILE: src/agent-core/tools/__tests__/envTools.unit.test.ts
 * PURPOSE:
 *   Unit tests for live-executing env_airquality and env_solar agent tools.
 *   Verifies live provider calls with AbortSignal timeouts, verified-only
 *   Tier-1 evidence emission on success, and structured unavailable payloads
 *   with zero EvidenceItem records when providers fail or keys are absent.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createEnvAirQualityTool } from '../envAirQuality';
import { createEnvSolarTool } from '../envSolar';
import type { AgentToolContext } from '../../types';

const mockCtx: AgentToolContext = {
  userId: 'u-1',
  tenantId: 't-1',
  sessionId: 's-1',
  traceId: 'trace-1',
  budgetRemainingCent: 100,
};

const CAPE_TOWN: [number, number] = [18.4241, -33.9249];

describe('env_airquality live execution & honest evidence', () => {
  it('calls Open-Meteo (and OpenAQ v3 when keyed) with AbortSignal and emits verified Tier-1 evidence', async () => {
    const prevKey = process.env.OPENAQ_API_KEY;
    process.env.OPENAQ_API_KEY = 'secret-openaq-key';
    const seenUrls: string[] = [];
    const seenSignals: unknown[] = [];

    const nowIso = new Date().toISOString();
    const mockFetch = (async (url: string | URL | Request, init?: RequestInit) => {
      const u = String(url);
      seenUrls.push(u);
      seenSignals.push(init?.signal);

      const parsedUrl = new URL(u);
      if (parsedUrl.hostname === 'air-quality-api.open-meteo.com') {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            current: {
              time: nowIso,
              us_aqi: 44,
              pm2_5: 25,
              pm10: 20,
              nitrogen_dioxide: 10,
              ozone: 40,
              sulphur_dioxide: 2,
              carbon_monoxide: 400,
            },
          }),
        };
      }
      if (parsedUrl.hostname === 'api.openaq.org' && parsedUrl.pathname === '/v3/locations') {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            results: [{
              id: 55,
              name: 'City Bowl',
              coordinates: { latitude: -33.9249, longitude: 18.4241 },
              datetimeLast: { utc: nowIso },
              sensors: [{ id: 701, parameter: { name: 'pm25', units: 'µg/m³' } }],
            }],
          }),
        };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          results: [{ sensorsId: 701, value: 19.5, datetime: { utc: nowIso } }],
        }),
      };
    }) as unknown as typeof fetch;

    try {
      const tool = createEnvAirQualityTool({ fetch: mockFetch });
      const res = await tool.handler({ center: CAPE_TOWN }, mockCtx);
      const data = (res.content[0] as { type: 'json'; data: any }).data;

      assert.equal(data.status, 'available');
      assert.equal(data.current.dominantPollutant, 'pm2_5', 'WHO 2021 normalization must rank PM2.5 above CO');
      assert.equal(data.measured.parameters.pm25, 19.5);
      assert.equal(res.evidence.length, 2, 'must emit Tier-1 evidence for both verified lookups');
      assert.equal(res.evidence[0].tier, 1);
      assert.equal(res.evidence[1].tier, 1);
      assert.equal(seenUrls.length, 3);
      for (const sig of seenSignals) {
        assert.ok(sig instanceof AbortSignal, 'every upstream call must pass an AbortSignal');
      }
      assert.ok(!JSON.stringify(res).includes('secret-openaq-key'), 'must never leak OPENAQ_API_KEY');
    } finally {
      if (prevKey === undefined) delete process.env.OPENAQ_API_KEY;
      else process.env.OPENAQ_API_KEY = prevKey;
    }
  });

  it('returns structured unavailable payload and zero EvidenceItems when provider fails', async () => {
    const prevKey = process.env.OPENAQ_API_KEY;
    delete process.env.OPENAQ_API_KEY;
    const mockFetch = (async () => ({
      ok: false,
      status: 503,
      json: async () => ({ error: 'down' }),
    })) as unknown as typeof fetch;

    try {
      const tool = createEnvAirQualityTool({ fetch: mockFetch });
      const res = await tool.handler({ center: CAPE_TOWN }, mockCtx);
      const data = (res.content[0] as { type: 'json'; data: any }).data;

      assert.equal(data.status, 'unavailable');
      assert.deepEqual(res.evidence, [], 'must emit ZERO EvidenceItem records on failure');
    } finally {
      if (prevKey !== undefined) process.env.OPENAQ_API_KEY = prevKey;
    }
  });
});

describe('env_solar live execution & honest evidence', () => {
  it('calls Google Solar API with AbortSignal and emits Tier-1 evidence only on verified solarPotential', async () => {
    const prevKey = process.env.GOOGLE_MAPS_PLATFORM_KEY;
    process.env.GOOGLE_MAPS_PLATFORM_KEY = 'secret-solar-key-123';
    let seenSignal: unknown;

    const mockFetch = (async (_url: string | URL | Request, init?: RequestInit) => {
      seenSignal = init?.signal;
      return {
        ok: true,
        status: 200,
        json: async () => ({
          solarPotential: {
            maxArrayPanelsCount: 18,
            maxArrayAreaMeters2: 85,
            maxSunshineHoursPerYear: 2100,
            panelCapacityWatts: 400,
            solarPanelConfigs: [
              { panelsCount: 18, yearlyEnergyDcKwh: 11250 },
            ],
          },
        }),
      };
    }) as unknown as typeof fetch;

    try {
      const tool = createEnvSolarTool({ fetch: mockFetch });
      const res = await tool.handler({ center: CAPE_TOWN }, mockCtx);
      const data = (res.content[0] as { type: 'json'; data: any }).data;

      assert.equal(data.status, 'available');
      assert.equal(data.solarPotential.yearlyEnergyDcKwh, 11250);
      assert.equal(res.evidence.length, 1);
      assert.equal(res.evidence[0].tier, 1);
      assert.ok(seenSignal instanceof AbortSignal, 'solar fetch must pass an AbortSignal');
      assert.ok(!JSON.stringify(res).includes('secret-solar-key-123'), 'must never leak GOOGLE_MAPS_PLATFORM_KEY');
    } finally {
      if (prevKey === undefined) delete process.env.GOOGLE_MAPS_PLATFORM_KEY;
      else process.env.GOOGLE_MAPS_PLATFORM_KEY = prevKey;
    }
  });

  it('returns structured unavailable payload and zero EvidenceItems when key is missing or upstream fails', async () => {
    const prevPlatform = process.env.GOOGLE_MAPS_PLATFORM_KEY;
    const prevLegacy = process.env.GOOGLE_SOLAR_API_KEY;
    delete process.env.GOOGLE_MAPS_PLATFORM_KEY;
    delete process.env.GOOGLE_SOLAR_API_KEY;

    try {
      let called = false;
      const toolNoKey = createEnvSolarTool({
        fetch: (async () => {
          called = true;
          throw new Error('should not be called');
        }) as unknown as typeof fetch,
      });
      const resNoKey = await toolNoKey.handler({ center: CAPE_TOWN }, mockCtx);
      assert.equal(called, false);
      assert.equal((resNoKey.content[0] as { type: 'json'; data: any }).data.status, 'unavailable');
      assert.deepEqual(resNoKey.evidence, []);

      process.env.GOOGLE_MAPS_PLATFORM_KEY = 'secret-solar-key-123';
      const toolError = createEnvSolarTool({
        fetch: (async () => ({ ok: false, status: 500, json: async () => ({}) })) as unknown as typeof fetch,
      });
      const resErr = await toolError.handler({ center: CAPE_TOWN }, mockCtx);
      assert.equal((resErr.content[0] as { type: 'json'; data: any }).data.status, 'unavailable');
      assert.deepEqual(resErr.evidence, []);
    } finally {
      if (prevPlatform !== undefined) process.env.GOOGLE_MAPS_PLATFORM_KEY = prevPlatform;
      else delete process.env.GOOGLE_MAPS_PLATFORM_KEY;
      if (prevLegacy !== undefined) process.env.GOOGLE_SOLAR_API_KEY = prevLegacy;
      else delete process.env.GOOGLE_SOLAR_API_KEY;
    }
  });
});
