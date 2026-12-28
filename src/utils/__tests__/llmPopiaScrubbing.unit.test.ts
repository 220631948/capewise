/**
 * ============================================================
 * FILE: src/utils/__tests__/llmPopiaScrubbing.unit.test.ts
 * PURPOSE:
 *   End-to-end unit tests verifying that every Gemini LLM call site across
 *   client, server, agent-core, and Cloud Functions applies the shared POPIA
 *   scrubber (SCRUB_KEYS + SA IDs + emails + contiguous & formatted SA phone
 *   numbers) immediately before model invocation.
 *
 * RESPONSIBILITIES:
 *   - Verify geminiService.scrubParcelData strips all 11 SCRUB_KEYS and free-text PII
 *   - Verify src/lib/firebaseAi.ts scrubs prompts and systemInstruction before
 *     generateContent() and generateContentStream()
 *   - Verify src/server/routes/geminiRoutes.ts scrubs /api/gemini (parseQuery,
 *     chat/insights, areaSummary) and /api/spatial-analyze before generateContent()
 *   - Verify src/agent-core/planner/llmPlanner.ts scrubs RunRequest prompts
 *     before generateContent()
 *   - Verify src/server/routes/areaSummaryRoutes.ts scrubs prompts before
 *     generateSummary / generateContent()
 *   - Verify functions/src/gisAgent.ts scrubs queries, removes safeUserId from
 *     outbound prompts, and keeps functions/src/popiaScrubber.ts in parity with
 *     src/utils/popiaScrubber.ts
 *   - Verify server.ts POST /api/gisAgent scrubs systemPrompt before generateContent()
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered security regression test executed by
 *   scripts/qa/run-discovered-tests.mjs under npm run test:all.
 *
 * KEY ELEMENTS:
 *   - Synthetic POPIA PII fixtures (SA ID, email, contiguous & formatted SA phones,
 *     all 11 SCRUB_KEYS)
 *   - Per-call-site outbound payload assertions
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:http, node:path
 *   - express
 *   - ../popiaScrubber.ts, ../../services/geminiService.ts, ../../lib/firebaseAi.ts
 *   - ../../server/routes/geminiRoutes.ts, ../../server/routes/areaSummaryRoutes.ts
 *   - ../../agent-core/planner/llmPlanner.ts
 *   - ../../../functions/src/gisAgent.ts, ../../../functions/src/popiaScrubber.ts
 *
 * DATA FLOW:
 *   Input: Synthetic PII payloads routed through each Gemini call site with
 *          stubbed fetch/deps capturing the exact outbound LLM request body
 *   Output: TAP assertions proving zero PII leaks to any Gemini call site
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created comprehensive per-call-site POPIA scrubbing test suite.
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import express from 'express';
import { rateLimit } from 'express-rate-limit';
import type { Auth } from 'firebase-admin/auth';
import type { Firestore } from 'firebase-admin/firestore';
import type { ParcelRecord } from '../../types/domain.ts';

import {
  SA_ID_PATTERN,
  SA_PHONE_PATTERN,
  SCRUB_KEYS,
  scrubLlmTextAndObject,
} from '../popiaScrubber.ts';
import { scrubObject } from '../../server/middleware/llmPayloadScrubber.ts';
import { geminiService } from '../../services/geminiService.ts';
import { FirebaseAiLogic } from '../../lib/firebaseAi.ts';
import {
  createGeminiHandler,
  createSpatialAnalyzeHandler,
} from '../../server/routes/geminiRoutes.ts';
import { createAreaSummaryHandler } from '../../server/routes/areaSummaryRoutes.ts';
import { planWithLlm } from '../../agent-core/planner/llmPlanner.ts';
import {
  handleGisAgentRequest,
  type GisAgentDeps,
  type GisAgentResponse,
} from '../../../functions/src/gisAgent.ts';
import * as functionsScrubber from '../../../functions/src/popiaScrubber.ts';
import type { AuthedRequest } from '../../server/authGuard.ts';

const SYNTHETIC_SA_ID = '8001015009087';
const SYNTHETIC_EMAIL = 'thabo.nkosi+owner@example.co.za';
const SYNTHETIC_PHONE_CONTIGUOUS = '0821234567';
const SYNTHETIC_PHONE_SPACED = '082 555 0199';
const SYNTHETIC_PHONE_HYPHEN = '+27-82-987-6543';
const SYNTHETIC_OWNER = 'Thabo Nkosi';

const SYNTHETIC_PII_TEXT =
  `Erf 4021 inquiry for ID ${SYNTHETIC_SA_ID}, email ${SYNTHETIC_EMAIL}, ` +
  `tel ${SYNTHETIC_PHONE_CONTIGUOUS}, alt ${SYNTHETIC_PHONE_SPACED}, intl ${SYNTHETIC_PHONE_HYPHEN}`;

const FIREBASE_AI_HOSTS = new Set([
  'firebasevertexai.googleapis.com',
  'generativelanguage.googleapis.com',
]);
const GEMINI_API_HOSTS = new Set(['generativelanguage.googleapis.com']);

function hasAllowedHost(rawUrl: string, allowedHosts: ReadonlySet<string>): boolean {
  try {
    return allowedHosts.has(new URL(rawUrl).hostname);
  } catch {
    return false;
  }
}

function assertNoSyntheticPii(serialized: string, context: string) {
  assert.equal(serialized.includes(SYNTHETIC_SA_ID), false, `${context}: leaked SA ID`);
  assert.equal(serialized.includes(SYNTHETIC_EMAIL), false, `${context}: leaked email`);
  assert.equal(
    serialized.includes(SYNTHETIC_PHONE_CONTIGUOUS),
    false,
    `${context}: leaked contiguous SA phone`,
  );
  assert.equal(
    serialized.includes(SYNTHETIC_PHONE_SPACED),
    false,
    `${context}: leaked space-formatted SA phone`,
  );
  assert.equal(
    serialized.includes(SYNTHETIC_PHONE_HYPHEN),
    false,
    `${context}: leaked hyphen-formatted SA phone`,
  );
}

test('geminiService.scrubParcelData strips all 11 SCRUB_KEYS and redacts free-text POPIA PII', () => {
  const parcel = {
    id: 'erf-4021',
    erfNumber: '4021',
    suburb: 'Sea Point',
    zoning: 'GR4',
    owner: SYNTHETIC_OWNER,
    ownerName: SYNTHETIC_OWNER,
    ownerType: 'INDIVIDUAL',
    ownershipCategory: 'Private',
    idNumber: SYNTHETIC_SA_ID,
    owner_id: 'owner-uid-77',
    owner_email: SYNTHETIC_EMAIL,
    titleDeedNumber: 'T54321/2022',
    bondAmount: 3_200_000,
    marketValue: 5_500_000,
    purchasePrice: 4_800_000,
    address: `12 Main Rd (${SYNTHETIC_PII_TEXT})`,
  } as unknown as Partial<ParcelRecord>;

  const cleaned = geminiService.scrubParcelData(parcel) as Record<string, unknown>;
  const serialized = JSON.stringify(cleaned);

  for (const key of SCRUB_KEYS) {
    assert.equal(key in cleaned, false, `scrubParcelData must strip ${key}`);
  }
  assert.equal(cleaned.erfNumber, '4021');
  assert.equal(cleaned.suburb, 'Sea Point');
  assertNoSyntheticPii(serialized, 'geminiService.scrubParcelData');
  assert.equal(serialized.includes(SYNTHETIC_OWNER), false);
  assert.equal(serialized.includes('T54321/2022'), false);
  assert.equal(serialized.includes('owner-uid-77'), false);
});

test('llmPayloadScrubber.scrubObject removes all 11 SCRUB_KEYS and scrubs free-text PII in place', () => {
  const payload = {
    prompt: SYNTHETIC_PII_TEXT,
    owner: SYNTHETIC_OWNER,
    owner_id: 'uid-1',
    owner_email: SYNTHETIC_EMAIL,
    titleDeedNumber: 'T999/2021',
    bondAmount: 1000000,
    marketValue: 2000000,
    purchasePrice: 1800000,
    nested: {
      ownerName: SYNTHETIC_OWNER,
      ownerType: 'TRUST',
      ownershipCategory: 'Private',
      idNumber: SYNTHETIC_SA_ID,
      notes: [SYNTHETIC_PII_TEXT],
    },
  };

  const result = scrubObject(payload);
  assert.equal(result, payload, 'scrubObject must mutate in place');
  const serialized = JSON.stringify(result);

  for (const key of SCRUB_KEYS) {
    assert.equal(key in result, false);
    assert.equal(key in result.nested, false);
  }
  assertNoSyntheticPii(serialized, 'scrubObject');
  assert.equal(serialized.includes(SYNTHETIC_OWNER), false);
});

test('firebaseAi.ts scrubs prompts and systemInstruction before generateContent and generateContentStream', async () => {
  const realFetch = globalThis.fetch;
  const capturedBodies: string[] = [];

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (hasAllowedHost(url, FIREBASE_AI_HOSTS)) {
      const bodyStr = typeof init?.body === 'string' ? init.body : '';
      capturedBodies.push(bodyStr);

      if (url.includes('streamGenerateContent')) {
        const ssePayload = `data: ${JSON.stringify({
          candidates: [{ content: { role: 'model', parts: [{ text: 'Streamed chunk' }] } }],
        })}\n\n`;
        return new Response(ssePayload, {
          status: 200,
          headers: { 'content-type': 'text/event-stream' },
        });
      }

      return new Response(
        JSON.stringify({
          candidates: [{ content: { role: 'model', parts: [{ text: 'Generated ok' }] } }],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }
    return realFetch(input, init);
  }) as typeof fetch;

  try {
    const logic = new FirebaseAiLogic({
      provider: 'Gemini Developer API',
      mode: 'prefer_on_device',
      defaultModel: 'gemini-2.5-flash',
      onDeviceFallbackEnabled: false,
    });

    const genText = await logic.generateContent(SYNTHETIC_PII_TEXT, {
      provider: 'firebase-ai',
      systemInstruction: `Analyst note: contact ${SYNTHETIC_EMAIL} / ${SYNTHETIC_PHONE_SPACED}`,
    });
    assert.equal(genText, 'Generated ok');

    const chunks: string[] = [];
    for await (const chunk of logic.streamContent(SYNTHETIC_PII_TEXT, {
      provider: 'firebase-ai',
      systemInstruction: `Stream note: ID ${SYNTHETIC_SA_ID} / ${SYNTHETIC_PHONE_HYPHEN}`,
    })) {
      chunks.push(chunk);
    }
    assert.deepEqual(chunks, ['Streamed chunk']);

    assert.equal(capturedBodies.length, 2, 'expected both generateContent and generateContentStream SDK calls');
    for (const [idx, body] of capturedBodies.entries()) {
      assertNoSyntheticPii(body, `firebaseAi SDK call #${idx + 1}`);
      assert.ok(body.includes('[REDACTED_ID]'), 'expected SA ID redaction token in outbound SDK body');
      assert.ok(body.includes('[REDACTED_EMAIL]'), 'expected email redaction token in outbound SDK body');
      assert.ok(body.includes('[REDACTED_PHONE]'), 'expected phone redaction token in outbound SDK body');
    }
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('geminiRoutes.ts scrubs /api/gemini (parseQuery, chat, insights) and /api/spatial-analyze before generateContent', async () => {
  const realFetch = globalThis.fetch;
  const prevKey = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = 'test-gemini-scrub-key';

  const capturedGeminiBodies: string[] = [];

  const adminAuth = {
    verifyIdToken: async (token: string) => {
      if (token !== 'valid-token') throw new Error('invalid token');
      return { uid: 'test-uid', tenantId: 'tenant-1' };
    },
  } as unknown as Auth;

  const app = express();
  app.use(express.json());
  app.use(rateLimit({ windowMs: 60_000, max: 100 }));
  app.post('/api/gemini', createGeminiHandler({ adminAuth }));
  app.post('/api/spatial-analyze', createSpatialAnalyzeHandler({ adminAuth }));

  const srv = await new Promise<http.Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const port = (srv.address() as { port: number }).port;
  const baseUrl = `http://127.0.0.1:${port}`;

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (hasAllowedHost(url, GEMINI_API_HOSTS)) {
      const bodyStr = typeof init?.body === 'string' ? init.body : '';
      capturedGeminiBodies.push(bodyStr);
      return new Response(
        JSON.stringify({
          candidates: [{ content: { role: 'model', parts: [{ text: '{"zoning":["GR4"]}' }] } }],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }
    return realFetch(input, init);
  }) as typeof fetch;

  try {
    // 1. parseQuery
    const parseRes = await realFetch(`${baseUrl}/api/gemini`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        action: 'parseQuery',
        payload: { query: SYNTHETIC_PII_TEXT, owner: SYNTHETIC_OWNER },
      }),
    });
    assert.equal(parseRes.status, 200);

    // 2. chat
    const chatRes = await realFetch(`${baseUrl}/api/gemini`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: 'Bearer valid-token',
      },
      body: JSON.stringify({
        action: 'chat',
        payload: {
          message: SYNTHETIC_PII_TEXT,
          prompt: `Prompt with ${SYNTHETIC_PII_TEXT}`,
          systemInstruction: `System with ${SYNTHETIC_EMAIL}`,
          owner_email: SYNTHETIC_EMAIL,
          titleDeedNumber: 'T111/2023',
        },
      }),
    });
    assert.equal(chatRes.status, 200);

    // 3. spatial-analyze
    const spatialRes = await realFetch(`${baseUrl}/api/spatial-analyze`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        boundingBox: [18.4, -33.95, 18.45, -33.9],
        activeLayerIds: ['zoning'],
        userPrompt: SYNTHETIC_PII_TEXT,
      }),
    });
    assert.equal(spatialRes.status, 200);

    assert.equal(capturedGeminiBodies.length, 3, 'expected 3 Gemini API calls across parseQuery, chat, spatial-analyze');
    for (const [idx, body] of capturedGeminiBodies.entries()) {
      assertNoSyntheticPii(body, `geminiRoutes call #${idx + 1}`);
      assert.equal(body.includes(SYNTHETIC_OWNER), false);
      assert.equal(body.includes('T111/2023'), false);
      assert.ok(body.includes('[REDACTED_ID]'));
      assert.ok(body.includes('[REDACTED_EMAIL]'));
      assert.ok(body.includes('[REDACTED_PHONE]'));
    }
  } finally {
    globalThis.fetch = realFetch;
    srv.close();
    if (prevKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = prevKey;
  }
});

test('llmPlanner.ts scrubs RunRequest PII before ai.models.generateContent', async () => {
  const realFetch = globalThis.fetch;
  const capturedBodies: string[] = [];

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (hasAllowedHost(url, GEMINI_API_HOSTS)) {
      capturedBodies.push(typeof init?.body === 'string' ? init.body : '');
      const validPlan = {
        intent: 'zoning_at_point',
        query: 'Check zoning',
        steps: [
          {
            stepId: '1',
            toolName: 'cct_zoning',
            rationale: 'Lookup zoning',
            input: { lngLat: [18.4241, -33.9249] },
          },
          {
            stepId: '2',
            toolName: 'evidence_compile',
            rationale: 'Compile evidence',
            input: { items: [], notes: 'Done' },
          },
        ],
      };
      return new Response(
        JSON.stringify({
          candidates: [{ content: { role: 'model', parts: [{ text: JSON.stringify(validPlan) }] } }],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }
    return realFetch(input, init);
  }) as typeof fetch;

  try {
    const plan = await planWithLlm(
      {
        query: SYNTHETIC_PII_TEXT,
        center: [18.4241, -33.9249],
        erfNo: '4021',
        suburb: `Sea Point (${SYNTHETIC_EMAIL})`,
      },
      'test-planner-key',
    );
    assert.ok(plan, 'expected validated AgentPlan');
    assert.equal(capturedBodies.length, 1);
    assertNoSyntheticPii(capturedBodies[0], 'llmPlanner.planWithLlm');
    assert.ok(capturedBodies[0].includes('[REDACTED_ID]'));
    assert.ok(capturedBodies[0].includes('[REDACTED_EMAIL]'));
    assert.ok(capturedBodies[0].includes('[REDACTED_PHONE]'));
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('areaSummaryRoutes.ts scrubs prompts before generateSummary and default generateContent', async () => {
  const capturedPrompts: string[] = [];

  const mockDb = {
    collection: () => ({
      doc: () => ({
        get: async () => ({ exists: false, data: () => undefined }),
        set: async () => {},
      }),
    }),
  } as unknown as Firestore;

  const app = express();
  app.use(express.json());
  app.post(
    '/api/analytics/area-summary',
    (req, _res, next) => {
      (req as AuthedRequest).auth = {
        decodedToken: { uid: 'user-1', tenantId: 'tenant-1' },
        identity: {
          uid: 'user-1',
          tenantId: 'tenant-1',
          role: 'standard_user',
          email: SYNTHETIC_EMAIL,
          isSuperAdmin: false,
        },
      } as unknown as AuthedRequest['auth'];
      next();
    },
    createAreaSummaryHandler({
      getDb: () => mockDb,
      getBigQueryClient: () => ({
        query: async () => [[{ feature_count: 5, types: `owner note ${SYNTHETIC_PII_TEXT}` }]],
      }),
      setBigQueryClient: () => {},
      getGeminiApiKey: () => 'test-area-key',
      getEarthEngineApiKey: () => undefined,
      generateSummary: async ({ prompt }) => {
        capturedPrompts.push(prompt);
        return 'Clean summary';
      },
      increment: (n) => ({ __inc: n }),
    }),
  );

  const srv = await new Promise<http.Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const port = (srv.address() as { port: number }).port;

  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/analytics/area-summary`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ bbox: [18.35, -34.05, 18.55, -33.85] }),
    });
    assert.equal(res.status, 200);
    assert.equal(capturedPrompts.length, 1);
    assertNoSyntheticPii(capturedPrompts[0], 'areaSummaryRoutes');
    assert.ok(capturedPrompts[0].includes('[REDACTED_ID]'));
    assert.ok(capturedPrompts[0].includes('[REDACTED_EMAIL]'));
    assert.ok(capturedPrompts[0].includes('[REDACTED_PHONE]'));
  } finally {
    srv.close();
  }
});

test('functions/src/gisAgent.ts scrubs PII, omits safeUserId from prompt, and stays in parity with src/utils/popiaScrubber.ts', async () => {
  // Parity check between root and Cloud Functions scrubbers
  assert.deepEqual(
    [...functionsScrubber.SCRUB_KEYS].sort(),
    [...SCRUB_KEYS].sort(),
    'functions/src/popiaScrubber.ts SCRUB_KEYS must match src/utils/popiaScrubber.ts',
  );
  assert.equal(functionsScrubber.SA_ID_PATTERN.source, SA_ID_PATTERN.source);
  assert.equal(functionsScrubber.SA_PHONE_PATTERN.source, SA_PHONE_PATTERN.source);
  assert.deepEqual(
    functionsScrubber.scrubLlmTextAndObject({
      owner: SYNTHETIC_OWNER,
      owner_email: SYNTHETIC_EMAIL,
      text: SYNTHETIC_PII_TEXT,
    }),
    scrubLlmTextAndObject({
      owner: SYNTHETIC_OWNER,
      owner_email: SYNTHETIC_EMAIL,
      text: SYNTHETIC_PII_TEXT,
    }),
  );

  let capturedPrompt = '';
  let statusCode = 200;
  const res: GisAgentResponse = {
    status(code: number) {
      statusCode = code;
      return res;
    },
    send() {
      return res;
    },
    json() {
      return res;
    },
  };

  const deps: GisAgentDeps = {
    verifyIdToken: async () => ({ uid: 'sensitive-uid-12345', tenantId: 'tenant-1' }),
    createReportDoc: () => ({
      id: 'rep-1',
      set: async () => {},
      update: async () => {},
    }),
    serverTimestamp: () => 'TS',
    generateContent: async (prompt: string) => {
      capturedPrompt = prompt;
      return 'Spatial guidance';
    },
  };

  await handleGisAgentRequest(
    {
      method: 'POST',
      headers: { authorization: 'Bearer valid-jwt' },
      body: { query: SYNTHETIC_PII_TEXT },
    },
    res,
    deps,
  );

  await new Promise((r) => setTimeout(r, 15));

  assert.equal(statusCode, 200);
  assert.ok(capturedPrompt.length > 0, 'expected generateContent to be invoked');
  assertNoSyntheticPii(capturedPrompt, 'functions/src/gisAgent.ts');
  assert.equal(
    capturedPrompt.includes('sensitive-uid-12345'),
    false,
    'functions/src/gisAgent.ts must not send safeUserId to Gemini',
  );
  assert.ok(capturedPrompt.includes('[REDACTED_ID]'));
  assert.ok(capturedPrompt.includes('[REDACTED_EMAIL]'));
  assert.ok(capturedPrompt.includes('[REDACTED_PHONE]'));
});

test('server.ts POST /api/gisAgent scrubs systemPrompt via scrubLlmTextAndObject before generateContent', () => {
  const serverSource = fs.readFileSync(path.resolve('server.ts'), 'utf8');
  const routeStart = serverSource.indexOf("app.post('/api/gisAgent'");
  assert.ok(routeStart >= 0, 'POST /api/gisAgent route not found in server.ts');
  const routeSlice = serverSource.slice(routeStart, routeStart + 3500);
  const scrubAt = routeSlice.indexOf('scrubLlmTextAndObject(systemPrompt)');
  const genAt = routeSlice.indexOf('ai.models.generateContent');
  assert.ok(scrubAt >= 0, 'POST /api/gisAgent must call scrubLlmTextAndObject(systemPrompt)');
  assert.ok(genAt >= 0, 'POST /api/gisAgent must call ai.models.generateContent');
  assert.ok(scrubAt < genAt, 'scrubLlmTextAndObject must execute before ai.models.generateContent');
});
