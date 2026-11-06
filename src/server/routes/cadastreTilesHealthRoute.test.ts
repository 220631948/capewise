/**
 * ============================================================
 * FILE: src/server/routes/cadastreTilesHealthRoute.test.ts
 * PURPOSE:
 *   Characterization tests for extracted GET /api/tiles/cadastre/health handler.
 *
 * RESPONSIBILITIES:
 *   - Assert 200 healthy payload and 503 unhealthy payload contracts
 *
 * ARCHITECTURE ROLE:
 *   Safety net for low-risk server.ts route extraction.
 *
 * KEY ELEMENTS:
 *   - createCadastreTilesHealthHandler success/failure cases
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ./cadastreTilesHealthRoute
 *
 * DATA FLOW:
 *   Input: mocked service factory + req/res
 *   Output: asserted status/body
 *
 * CHANGE NOTES:
 *   - Preserves existing error contract: 503 { healthy:false, error }.
 *
 * AI AGENT NOTES:
 *   - Keep injectable; never touch PMTiles/network in unit tests.
 * ============================================================
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createCadastreTilesHealthHandler } from './cadastreTilesHealthRoute.ts';

function makeRes() {
  const result: { statusCode?: number; body?: unknown } = {};
  return {
    result,
    res: {
      status(code: number) {
        result.statusCode = code;
        return this;
      },
      json(body: unknown) {
        result.body = body;
        return this;
      },
    },
  };
}

test('cadastre tiles health returns healthy header payload', async () => {
  const handler = createCadastreTilesHealthHandler({
    createService: () => ({
      getHeader: async () => ({ tileType: 'mvt', rootDirectoryLength: 42 }),
    }),
  });
  const { res, result } = makeRes();
  await handler({} as never, res as never, (() => {}) as never);
  assert.deepEqual(result.body, { healthy: true, tileType: 'mvt', rootDirectoryLength: 42 });
});

test('cadastre tiles health returns 503 on service failure', async () => {
  const handler = createCadastreTilesHealthHandler({
    createService: () => ({
      getHeader: async () => {
        throw new Error('pmtiles unavailable');
      },
    }),
  });
  const { res, result } = makeRes();
  await handler({} as never, res as never, (() => {}) as never);
  assert.equal(result.statusCode, 503);
  assert.deepEqual(result.body, { healthy: false, error: 'pmtiles unavailable' });
});
