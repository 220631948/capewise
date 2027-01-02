/**
 * ============================================================
 * FILE: src/server/routes/mcpSandboxRoutes.test.ts
 * PURPOSE:
 *   Unit and HTTP tests for POST /api/mcp/sandbox ensuring strict
 *   read-only tool allowlisting, input validation, zero-invention
 *   envelopes, and 32,000-byte response budget enforcement.
 * ============================================================
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';
import { createMcpSandboxHandler, SANDBOX_ALLOWED_TOOLS } from './mcpSandboxRoutes.ts';

async function withSandboxServer(fn: (baseUrl: string) => Promise<void>) {
  const app = express();
  app.use(express.json());
  app.post('/api/mcp/sandbox', createMcpSandboxHandler({ now: () => new Date('2026-12-30T12:00:00.000Z') }));

  const server = await new Promise<http.Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  try {
    const addr = server.address();
    assert.ok(addr && typeof addr !== 'string');
    await fn(`http://127.0.0.1:${addr.port}`);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

describe('POST /api/mcp/sandbox', () => {
  test('executes all 4 allowlisted read-only advisory tools with 32,000-byte budget metadata', async () => {
    await withSandboxServer(async (baseUrl) => {
      // 1. capewise_health
      const healthRes = await fetch(`${baseUrl}/api/mcp/sandbox`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tool: 'capewise_health' }),
      });
      assert.equal(healthRes.status, 200);
      const healthJson = (await healthRes.json()) as Record<string, any>;
      assert.equal(healthJson.ok, true);
      assert.equal(healthJson.sandbox, true);
      assert.equal(healthJson.budgetLimitBytes, 32000);
      assert.equal(healthJson.result.status, 'ok');

      // 2. search_parcels
      const searchRes = await fetch(`${baseUrl}/api/mcp/sandbox`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tool: 'search_parcels', arguments: { query: 'Retreat', limit: 3 } }),
      });
      assert.equal(searchRes.status, 200);
      const searchJson = (await searchRes.json()) as Record<string, any>;
      assert.equal(searchJson.ok, true);
      assert.ok(Array.isArray(searchJson.result.results));
      assert.ok(searchJson.result.provenanceEnvelope);

      // 3. compute_zoning_envelope
      const zoningRes = await fetch(`${baseUrl}/api/mcp/sandbox`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tool: 'compute_zoning_envelope',
          arguments: { zoningCode: 'GR2', parcelAreaM2: 650 },
        }),
      });
      assert.equal(zoningRes.status, 200);
      const zoningJson = (await zoningRes.json()) as Record<string, any>;
      assert.equal(zoningJson.ok, true);
      assert.ok(typeof zoningJson.result.disclaimer === 'string' && zoningJson.result.disclaimer.length > 0);
      assert.ok(zoningJson.result.envelope.gfaM2 > 0);

      // 4. calculate_municipal_rates
      const ratesRes = await fetch(`${baseUrl}/api/mcp/sandbox`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tool: 'calculate_municipal_rates',
          arguments: { marketValueZar: 2450000, zoningCode: 'SR1' },
        }),
      });
      assert.equal(ratesRes.status, 200);
      const ratesJson = (await ratesRes.json()) as Record<string, any>;
      assert.equal(ratesJson.ok, true);
      assert.ok(typeof ratesJson.result.rates.estimatedMonthlyTotalZar === 'number');
      assert.ok(typeof ratesJson.result.disclaimer === 'string');
    });
  });

  test('rejects non-allowlisted tools and invalid arguments with HTTP 400', async () => {
    await withSandboxServer(async (baseUrl) => {
      const blockedRes = await fetch(`${baseUrl}/api/mcp/sandbox`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tool: 'c3_service_velocity', arguments: { suburb: 'Sea Point' } }),
      });
      assert.equal(blockedRes.status, 400);
      const blockedJson = (await blockedRes.json()) as Record<string, any>;
      assert.equal(blockedJson.code, 'TOOL_NOT_ALLOWED_IN_SANDBOX');
      assert.deepEqual(blockedJson.allowedTools, [...SANDBOX_ALLOWED_TOOLS]);

      const badArgsRes = await fetch(`${baseUrl}/api/mcp/sandbox`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tool: 'compute_zoning_envelope', arguments: { zoningCode: 'SR1', parcelAreaM2: -50 } }),
      });
      assert.equal(badArgsRes.status, 400);
      const badArgsJson = (await badArgsRes.json()) as Record<string, any>;
      assert.equal(badArgsJson.code, 'INVALID_SANDBOX_ARGUMENTS');
    });
  });

  test('executes industrial_siting_scorecard and infrastructure_siting_screen teasers and rejects [0, 0]', async () => {
    await withSandboxServer(async (baseUrl) => {
      const indRes = await fetch(`${baseUrl}/api/mcp/sandbox`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tool: 'industrial_siting_scorecard',
          arguments: { zoningCode: 'GI2', parcelAreaM2: 12000, coordinates: [18.5162, -33.8764] },
        }),
      });
      assert.equal(indRes.status, 200);
      const indJson = (await indRes.json()) as Record<string, any>;
      assert.equal(indJson.ok, true);
      assert.equal(indJson.result.mode, 'teaser');
      assert.equal(indJson.result.telemetryLocked, true);
      assert.equal(indJson.result.grid.installedMva, null);
      assert.equal(indJson.result.grid.spareBreakers, null);
      assert.ok(indJson.result.statutoryNotices.eskomDirectSupplyNotice);

      const infraRes = await fetch(`${baseUrl}/api/mcp/sandbox`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tool: 'infrastructure_siting_screen',
          arguments: { profile: 'grid_scale_bess', zoningCode: 'GI2', coordinates: [18.5162, -33.8764] },
        }),
      });
      assert.equal(infraRes.status, 200);
      const infraJson = (await infraRes.json()) as Record<string, any>;
      assert.equal(infraJson.ok, true);
      assert.equal(infraJson.result.mode, 'teaser');
      assert.equal(infraJson.result.telemetryLocked, true);
      assert.equal(infraJson.result.substationSummary.installedMva, null);
      assert.equal(infraJson.result.bufferSummary.buffersLocked, true);
      assert.ok(infraJson.result.notices.eskomDirectSupplyCaveat);

      // Reject [0, 0] Null Island on both siting tools
      for (const tool of ['industrial_siting_scorecard', 'infrastructure_siting_screen']) {
        const nullIslandRes = await fetch(`${baseUrl}/api/mcp/sandbox`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            tool,
            arguments: { coordinates: [0, 0], zoningCode: 'GI2', profile: '5g_mast' },
          }),
        });
        assert.equal(nullIslandRes.status, 400);
        const nullIslandJson = (await nullIslandRes.json()) as Record<string, any>;
        assert.equal(nullIslandJson.code, 'INVALID_SANDBOX_ARGUMENTS');
      }
    });
  });
});
