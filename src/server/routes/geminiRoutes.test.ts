/**
 * ============================================================
 * FILE: src/server/routes/geminiRoutes.test.ts
 * PURPOSE:
 *   Characterization tests for POST /api/gemini and POST /api/spatial-analyze
 *   after their handler bodies moved into geminiRoutes.ts (slice S1). Pins the
 *   validation order, ID-token gate, missing-key fallbacks and exact error
 *   strings observed before the move.
 *
 * RESPONSIBILITIES:
 *   - Assert parseQuery query validation (missing / >2000 chars)
 *   - Assert chat token gate (missing / invalid) runs after input validation
 *   - Assert missing-key fallbacks for chat and areaSummary
 *   - Assert unknown action still returns 400 "Invalid action"
 *   - Assert spatial-analyze fallback and userPrompt validation
 *
 * ARCHITECTURE ROLE:
 *   Golden-master safety net for modularization slice S1. Runs fully offline:
 *   GEMINI_API_KEY is forced unset except for the one validation case, and the
 *   Firebase Admin app is a stub. No model call is ever attempted.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - express + node:http (real server on an ephemeral port)
 *   - ./geminiRoutes.ts
 *
 * DATA FLOW:
 *   Input: JSON POSTs mounted as in server.ts, with a stubbed Bearer token.
 *   Output: status codes and JSON bodies asserted against the pre-move shape.
 *
 * CHANGE NOTES:
 *   - 2026-11-17: Created with the S1 extraction, following contextRoutes.test.ts.
 *   - Middleware stays in server.ts; these tests exercise handlers alone.
 *
 * AI AGENT NOTES:
 *   - Error strings are contract-bearing; do not reword them to fix a test.
 *   - parseQuery is intentionally public (rate-limited inline in server.ts).
 * ============================================================
 */

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import type { Server } from 'node:http';
import { createGeminiHandler, createSpatialAnalyzeHandler } from './geminiRoutes.ts';

const realFetch = globalThis.fetch;
const originalKey = process.env.GEMINI_API_KEY;
let server: Server | undefined;
let baseUrl = '';

const adminApp = {
  auth: () => ({
    verifyIdToken: async (token: string) => {
      if (token !== 'valid-token') throw new Error('invalid token');
      return { uid: 'test-user' };
    },
  }),
};

before(async () => {
  delete process.env.GEMINI_API_KEY;
  const app = express();
  app.use(express.json());
  app.post('/api/gemini', createGeminiHandler({ adminApp }));
  app.post('/api/spatial-analyze', createSpatialAnalyzeHandler({ adminApp }));
  server = await new Promise<Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('no ephemeral port');
  baseUrl = `http://127.0.0.1:${address.port}`;
});

after(() => {
  server?.close();
  if (originalKey === undefined) delete process.env.GEMINI_API_KEY;
  else process.env.GEMINI_API_KEY = originalKey;
});

async function post(path: string, body: unknown, token?: string) {
  return realFetch(`${baseUrl}${path}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  });
}

test('gemini parseQuery requires a query string', async () => {
  const res = await post('/api/gemini', { action: 'parseQuery', payload: {} });
  assert.equal(res.status, 400);
  assert.deepEqual(await res.json(), { error: 'Query required as string <= 2000 chars.' });
});

test('gemini parseQuery rejects a query longer than 2000 chars', async () => {
  const res = await post('/api/gemini', {
    action: 'parseQuery',
    payload: { query: 'x'.repeat(2001) },
  });
  assert.equal(res.status, 400);
  assert.deepEqual(await res.json(), { error: 'Query required as string <= 2000 chars.' });
});

test('gemini chat requires an ID token', async () => {
  const res = await post('/api/gemini', { action: 'chat', payload: { message: 'hello' } });
  assert.equal(res.status, 401);
  assert.deepEqual(await res.json(), {
    error: 'Unauthorized: Missing ID token for Gemini chat/insights.',
  });
});

test('gemini chat rejects an invalid ID token', async () => {
  const res = await post(
    '/api/gemini',
    { action: 'chat', payload: { message: 'hello' } },
    'bad-token'
  );
  assert.equal(res.status, 401);
  assert.deepEqual(await res.json(), { error: 'Invalid or expired ID token.' });
});

test('gemini chat falls back when the server key is absent', async () => {
  const res = await post(
    '/api/gemini',
    { action: 'chat', payload: { message: 'hello' } },
    'valid-token'
  );
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), {
    text: null,
    fallback: true,
    warning: 'Gemini API key not configured on server. Client fallback active.',
  });
});

test('gemini areaSummary uses the deterministic template without a key', async () => {
  const res = await post('/api/gemini', {
    action: 'areaSummary',
    payload: {
      evidencePacket: {
        parcel: { erfNumber: '1042', suburb: 'Retreat' },
        zoning: { code: 'SR1' },
        evidenceHash: 'abc123',
      },
    },
  });
  assert.equal(res.status, 200);
  const json: any = await res.json();
  assert.equal(json.fallback, true);
  assert.equal(json.evidenceHash, 'abc123');
  assert.match(json.facts, /Parcel 1042 in Retreat/);
  assert.deepEqual(json.unavailable, ['ai-synthesis']);
});

test('gemini unknown action falls back when no key is configured', async () => {
  const res = await post('/api/gemini', { action: 'bogus', payload: {} });
  assert.equal(res.status, 200); // no key short-circuits before action dispatch
  assert.deepEqual(await res.json(), {
    text: null,
    fallback: true,
    warning: 'Gemini API key not configured on server. Client fallback active.',
  });
});

test('gemini unknown action with a key returns 400 Invalid action', async () => {
  process.env.GEMINI_API_KEY = 'offline-test-key';
  try {
    const res = await post('/api/gemini', { action: 'bogus', payload: {} });
    assert.equal(res.status, 400);
    assert.deepEqual(await res.json(), { error: 'Invalid action' });
  } finally {
    delete process.env.GEMINI_API_KEY;
  }
});

test('spatial-analyze falls back when the server key is absent', async () => {
  const res = await post('/api/spatial-analyze', { userPrompt: 'analyse this' });
  assert.equal(res.status, 200);
  assert.equal((await res.json()).fallback, true);
});

test('spatial-analyze validates userPrompt before any model call', async () => {
  process.env.GEMINI_API_KEY = 'offline-test-key';
  try {
    const res = await post('/api/spatial-analyze', { userPrompt: '   ' });
    assert.equal(res.status, 400);
    assert.deepEqual(await res.json(), {
      error: 'Invalid payload: userPrompt is required as a non-empty string',
    });
  } finally {
    delete process.env.GEMINI_API_KEY;
  }
});
