/**
 * ============================================================
 * FILE: src/server/routes/valuationAppealPacket.test.ts
 * PURPOSE:
 *   Characterization tests for POST /api/valuation/appeal/generate-packet
 *   after its handler body moved from server.ts into valuationAppealPacket.ts.
 *   Pins the HTTP contract observed before the move: success shape, a valid
 *   non-empty PDF, seal metadata, statutory-rate delegation, and the exact
 *   Null-Island rejection.
 *
 * RESPONSIBILITIES:
 *   - Assert a default fixture returns success with a %PDF payload
 *   - Assert summary fields come from coctFY2025(), not hardcoded rates
 *   - Assert [0, 0] is rejected with 400 NULL_ISLAND
 *   - Assert the promoted sanitizeAgentText keeps its byte semantics
 *
 * ARCHITECTURE ROLE:
 *   Golden-master safety net for modularization slice S2. Runs offline with an
 *   injected stubbed getDb so no Firestore/Postgres connection is required.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - express + node:http (real server on an ephemeral port)
 *   - ./valuationAppealPacket.ts and ../text/sanitizeAgentText.ts
 *
 * DATA FLOW:
 *   Input: JSON POST against the extracted handler mounted as in server.ts.
 *   Output: status codes and JSON bodies asserted against the pre-move shape.
 *
 * CHANGE NOTES:
 *   - 2026-11-17: Created with the S2 extraction, following contextRoutes.test.ts.
 *   - Middleware (planningLimiter, requireAuth, entitlement) stays in server.ts
 *     and is intentionally absent here; this tests the handler alone.
 *
 * AI AGENT NOTES:
 *   - The NULL_ISLAND error string and code are contract-bearing.
 *   - Never assert a hardcoded rate: call coctFY2025() in the expectation too.
 * ============================================================
 */

import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import type { Server } from 'node:http';
import { createValuationAppealPacketHandler } from './valuationAppealPacket.ts';
import { sanitizeAgentText } from '../text/sanitizeAgentText.ts';
import { coctFY2025 } from '../../services/SpatialComputationService.ts';

const realFetch = globalThis.fetch;
let server: Server | undefined;
let baseUrl = '';

function mount() {
  const app = express();
  app.use(express.json());
  app.post(
    '/api/valuation/appeal/generate-packet',
    createValuationAppealPacketHandler({
      getDb: () => undefined,
      sanitizeAgentText,
      clampInt: (v, def, min, max) => {
        const n = v === undefined ? def : Number(v);
        if (!Number.isFinite(n)) return def;
        return Math.min(max, Math.max(min, Math.floor(n)));
      },
      planningError: (res, err) => {
        res.status(err?.status || 500).json({
          success: false,
          error: err?.message || 'Planning request failed',
          code: err?.code || 'PLANNING_ERROR',
        });
      },
    })
  );
  return app;
}

async function start() {
  server = await new Promise<Server>((resolve) => {
    const s = mount().listen(0, '127.0.0.1', () => resolve(s));
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('no ephemeral port');
  baseUrl = `http://127.0.0.1:${address.port}`;
}

async function post(body: unknown) {
  return realFetch(`${baseUrl}/api/valuation/appeal/generate-packet`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-tenant-id': 'char-test' },
    body: JSON.stringify(body),
  });
}

after(() => server?.close());

test('generate-packet returns a valid PDF and unchanged success shape', async () => {
  await start();
  const res = await post({ erfNumber: '1042', suburb: 'Retreat' });
  assert.equal(res.status, 200);
  const json: any = await res.json();
  assert.equal(json.success, true);
  assert.match(json.packetId, /^mpra-obj-/);
  assert.match(json.objectionNumber, /^COCT-OB-2025-1042-/);
  assert.equal(json.formType, 'FORM_A_RESIDENTIAL');
  assert.equal(json.summary.erfNumber, '1042');
  assert.ok(json.seal.hash && json.seal.shortCode);

  const pdf = Buffer.from(json.pdfBase64, 'base64').toString('latin1');
  assert.ok(pdf.startsWith('%PDF-'), 'payload must be a real PDF');
  assert.ok(pdf.length > 2000, 'PDF must not be empty');
});

test('generate-packet delegates statutory rates to coctFY2025', async () => {
  const current = coctFY2025(4850000, 'Single Residential 1');
  const proposed = coctFY2025(3950000, 'Single Residential 1');
  const expectedSavings = Math.max(
    0,
    current.monthlyPropertyRatesZar - proposed.monthlyPropertyRatesZar
  );
  const res = await post({
    erfNumber: '1042',
    rollValuationZar: 4850000,
    proposedValuationZar: 3950000,
  });
  assert.equal(res.status, 200);
  const json: any = await res.json();
  assert.equal(json.summary.currentRollValuationZar, 4850000);
  assert.equal(json.summary.projectedMonthlySavingsZar, expectedSavings);
  assert.equal(json.summary.projectedAnnualSavingsZar, expectedSavings * 12);
  assert.equal(json.summary.projectedFiveYearSavingsZar, expectedSavings * 60);
});

test('generate-packet rejects Null Island with the original error contract', async () => {
  const res = await post({ erfNumber: '1042', coordinates: [0, 0] });
  assert.equal(res.status, 400);
  assert.deepEqual(await res.json(), {
    success: false,
    error: 'Spatial operations cannot be anchored on Null Island [0,0]',
    code: 'NULL_ISLAND',
  });
});

test('promoted sanitizeAgentText keeps its exact byte semantics', () => {
  assert.equal(sanitizeAgentText('a\u0000b\u000Bc\u0009d'), 'abc\u0009d');
  assert.equal(sanitizeAgentText('abcdef', 3), 'abc');
  assert.equal(sanitizeAgentText(undefined as any, 5), '');
});
