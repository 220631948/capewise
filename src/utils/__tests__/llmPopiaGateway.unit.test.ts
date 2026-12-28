/**
 * ============================================================
 * FILE: src/utils/__tests__/llmPopiaGateway.unit.test.ts
 * PURPOSE:
 *   End-to-end unit tests verifying centralized POPIA scrubbing across every
 *   outbound Google Gemini gateway and client-side parcel scrubber:
 *   - Canonical 11-key SCRUB_KEYS parity across popiaScrubber, llmPayloadScrubber,
 *     geminiService.scrubParcelData, and functions/src/popiaScrubber.ts
 *   - Free-text redaction of 13-digit SA IDs, emails, and contiguous/formatted
 *     SA phone numbers before reaching generateContent in geminiRoutes.ts,
 *     areaSummaryRoutes.ts, llmPlanner.ts, and functions/src/gisAgent.ts
 *   - Restriction of src/lib/firebaseAi.ts strictly to InferenceMode.ONLY_ON_DEVICE
 *     with zero direct browser-to-cloud Gemini fallback
 *
 * RESPONSIBILITIES:
 *   - Prevent client/server/Cloud Functions POPIA scrubber drift
 *   - Verify no raw PII reaches any Gemini model invocation
 *   - Verify firebaseAi.ts never configures direct cloud Gemini inference
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered unit test executed by scripts/qa/run-discovered-tests.mjs
 *   under npm run test:all.
 *
 * KEY ELEMENTS:
 *   - SCRUB_KEYS, scrubLlmPayload (src/utils/popiaScrubber.ts & functions/src/popiaScrubber.ts)
 *   - scrubObject (src/server/middleware/llmPayloadScrubber.ts)
 *   - geminiService.scrubParcelData (src/services/geminiService.ts)
 *   - createGeminiHandler, createSpatialAnalyzeHandler (src/server/routes/geminiRoutes.ts)
 *   - createAreaSummaryHandler (src/server/routes/areaSummaryRoutes.ts)
 *   - planWithLlm (src/agent-core/planner/llmPlanner.ts)
 *   - handleGisAgentRequest (functions/src/gisAgent.ts)
 *   - src/lib/firebaseAi.ts
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:http, node:path
 *   - express, express-rate-limit
 *   - affected scrubber, service, route, planner, and Cloud Function modules
 *
 * DATA FLOW:
 *   Input: Synthetic parcel objects and free-text prompts containing SA IDs,
 *          emails, and SA phone numbers
 *   Output: Assertions that all PII keys and free-text identifiers are redacted
 *           prior to model invocation
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created suite for centralized outbound LLM POPIA gateway.
 *   - 2026-12-28: Mounted express-rate-limit on Express test harness routes and
 *     added prototype-pollution regression coverage for scrubLlmPayload and scrubObject.
 *
 * AI AGENT NOTES:
 *   - Runs fully offline with injected generateContent doubles; zero network calls.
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
  SCRUB_KEYS as CANONICAL_SCRUB_KEYS,
  SA_ID_PATTERN,
  SA_PHONE_PATTERN,
  SERVER_EMAIL_PATTERN,
  SERVER_POPIA_TOKENS,
  scrubLlmPayload,
} from '../popiaScrubber.ts';
import {
  SCRUB_KEYS as SERVER_SCRUB_KEYS,
  scrubObject,
} from '../../server/middleware/llmPayloadScrubber.ts';
import {
  SCRUB_KEYS as FUNCTIONS_SCRUB_KEYS,
  SA_ID_PATTERN as FUNCTIONS_SA_ID_PATTERN,
  SA_PHONE_PATTERN as FUNCTIONS_SA_PHONE_PATTERN,
  SERVER_EMAIL_PATTERN as FUNCTIONS_SERVER_EMAIL_PATTERN,
  SERVER_POPIA_TOKENS as FUNCTIONS_SERVER_POPIA_TOKENS,
  scrubLlmPayload as functionsScrubLlmPayload,
} from '../../../functions/src/popiaScrubber.ts';
import { geminiService } from '../../services/geminiService.ts';
import {
  buildOnDeviceModelConfig,
} from '../../lib/firebaseAi.ts';
import { InferenceMode } from 'firebase/ai';
import {
  createGeminiHandler,
  createSpatialAnalyzeHandler,
  type GeminiGenerateContentParams,
} from '../../server/routes/geminiRoutes.ts';
import { createAreaSummaryHandler } from '../../server/routes/areaSummaryRoutes.ts';
import type { AuthedRequest } from '../../server/authGuard.ts';
import { planWithLlm } from '../../agent-core/planner/llmPlanner.ts';
import {
  handleGisAgentRequest,
  type GisAgentDeps,
  type GisAgentResponse,
} from '../../../functions/src/gisAgent.ts';

const SAMPLE_SA_ID = '8001015009087';
const SAMPLE_EMAIL = 'jan.vandermerwe+owner@example.co.za';
const SAMPLE_PHONE_COMPACT = '0821234567';
const SAMPLE_PHONE_SPACED = '082 123 4567';
const SAMPLE_PHONE_HYPHEN = '+27-82-123-4567';
const SAMPLE_FREE_TEXT =
  `Check zoning for Erf 1042 owned by ID ${SAMPLE_SA_ID}, email ${SAMPLE_EMAIL}, ` +
  `tel ${SAMPLE_PHONE_COMPACT}, alt ${SAMPLE_PHONE_SPACED}, intl ${SAMPLE_PHONE_HYPHEN}.`;

function assertNoRawPii(text: string, context: string) {
  assert.equal(text.includes(SAMPLE_SA_ID), false, `${context}: raw SA ID leaked`);
  assert.equal(text.includes(SAMPLE_EMAIL), false, `${context}: raw email leaked`);
  assert.equal(text.includes(SAMPLE_PHONE_COMPACT), false, `${context}: raw compact phone leaked`);
  assert.equal(text.includes(SAMPLE_PHONE_SPACED), false, `${context}: raw spaced phone leaked`);
  assert.equal(text.includes(SAMPLE_PHONE_HYPHEN), false, `${context}: raw hyphenated phone leaked`);
  assert.equal(text.includes('[REDACTED_ID]'), true, `${context}: expected [REDACTED_ID] token`);
  assert.equal(text.includes('[REDACTED_EMAIL]'), true, `${context}: expected [REDACTED_EMAIL] token`);
  assert.equal(text.includes('[REDACTED_PHONE]'), true, `${context}: expected [REDACTED_PHONE] token`);
}

test('scrubParcelData strips all 11 canonical SCRUB_KEYS and matches llmPayloadScrubber.ts', () => {
  assert.equal(CANONICAL_SCRUB_KEYS.size, 11);
  assert.deepEqual([...SERVER_SCRUB_KEYS].sort(), [...CANONICAL_SCRUB_KEYS].sort());
  assert.deepEqual([...FUNCTIONS_SCRUB_KEYS].sort(), [...CANONICAL_SCRUB_KEYS].sort());

  const parcelWithAllSensitiveFields: Record<string, unknown> = {
    erfNumber: '1042',
    suburb: 'Sea Point',
    zoning: 'GR4',
    notes: SAMPLE_FREE_TEXT,
    owner: 'Jan van der Merwe',
    ownerName: 'Jan van der Merwe',
    ownerType: 'INDIVIDUAL',
    ownershipCategory: 'Freehold',
    idNumber: SAMPLE_SA_ID,
    owner_id: 'uid-owner-123',
    owner_email: SAMPLE_EMAIL,
    titleDeedNumber: 'T12345/2020',
    bondAmount: 2_500_000,
    marketValue: 4_800_000,
    purchasePrice: 4_200_000,
    nested: {
      owner: 'Nested Owner',
      owner_email: 'nested@example.co.za',
      titleDeedNumber: 'T99999/2021',
      label: `Contact 021-555-1234`,
    },
  };

  const clientCleaned = geminiService.scrubParcelData(
    parcelWithAllSensitiveFields as unknown as Partial<ParcelRecord>,
  ) as Record<string, unknown>;
  const serverCleaned = scrubObject(
    structuredClone(parcelWithAllSensitiveFields),
  ) as Record<string, unknown>;

  for (const key of CANONICAL_SCRUB_KEYS) {
    assert.equal(key in clientCleaned, false, `scrubParcelData left canonical key "${key}"`);
    assert.equal(key in serverCleaned, false, `scrubObject left canonical key "${key}"`);
  }

  const cleanedNested = clientCleaned.nested as Record<string, unknown>;
  assert.equal('owner' in cleanedNested, false);
  assert.equal('owner_email' in cleanedNested, false);
  assert.equal('titleDeedNumber' in cleanedNested, false);
  assert.equal(cleanedNested.label, 'Contact [REDACTED_PHONE]');
  assertNoRawPii(String(clientCleaned.notes), 'scrubParcelData.notes');
  assert.deepEqual(clientCleaned, serverCleaned);
  assert.equal(clientCleaned.erfNumber, '1042');
  assert.equal(clientCleaned.suburb, 'Sea Point');
  assert.equal(clientCleaned.zoning, 'GR4');
});

test('functions/src/popiaScrubber.ts stays in exact parity with src/utils/popiaScrubber.ts', () => {
  assert.deepEqual([...FUNCTIONS_SCRUB_KEYS].sort(), [...CANONICAL_SCRUB_KEYS].sort());
  assert.equal(FUNCTIONS_SA_ID_PATTERN.source, SA_ID_PATTERN.source);
  assert.equal(FUNCTIONS_SA_PHONE_PATTERN.source, SA_PHONE_PATTERN.source);
  assert.equal(FUNCTIONS_SERVER_EMAIL_PATTERN.source, SERVER_EMAIL_PATTERN.source);
  assert.deepEqual(FUNCTIONS_SERVER_POPIA_TOKENS, SERVER_POPIA_TOKENS);

  const sample = {
    owner: 'Secret Owner',
    owner_email: SAMPLE_EMAIL,
    prompt: SAMPLE_FREE_TEXT,
    erf: '1042',
  };
  assert.deepEqual(functionsScrubLlmPayload(sample), scrubLlmPayload(sample));
});

test('geminiRoutes.ts redacts SA IDs, emails, and phone numbers before generateContent across parseQuery, chat, insights, and spatial-analyze', async () => {
  const prevKey = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = 'offline-test-key';

  const capturedCalls: GeminiGenerateContentParams[] = [];
  const adminAuth = {
    verifyIdToken: async (token: string) => {
      if (token !== 'valid-token') throw new Error('invalid token');
      return { uid: 'test-user', tenantId: 'tenant-1' };
    },
  } as unknown as Auth;

  const testGeminiLimiter = rateLimit({
    windowMs: 60_000,
    max: 1000,
    standardHeaders: false,
    legacyHeaders: false,
    validate: { trustProxy: false, forwardedHeader: false },
  });
  const app = express();
  app.use(express.json());
  app.post(
    '/api/gemini',
    testGeminiLimiter,
    createGeminiHandler({
      adminAuth,
      generateContent: async (params) => {
        capturedCalls.push(params);
        return { text: '{"ok":true}' };
      },
    }),
  );
  app.post(
    '/api/spatial-analyze',
    testGeminiLimiter,
    createSpatialAnalyzeHandler({
      adminAuth,
      generateContent: async (params) => {
        capturedCalls.push(params);
        return { text: 'Advisory spatial analysis.' };
      },
    }),
  );

  const server = await new Promise<http.Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const port = (server.address() as { port: number }).port;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // 1. parseQuery
    const parseRes = await fetch(`${baseUrl}/api/gemini`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        action: 'parseQuery',
        payload: { query: SAMPLE_FREE_TEXT, owner: 'Leak Owner' },
      }),
    });
    assert.equal(parseRes.status, 200);
    assert.equal(capturedCalls.length, 1);
    assertNoRawPii(capturedCalls[0].contents, 'geminiRoutes.parseQuery');

    // 2. chat
    const chatRes = await fetch(`${baseUrl}/api/gemini`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: 'Bearer valid-token',
      },
      body: JSON.stringify({
        action: 'chat',
        payload: {
          message: SAMPLE_FREE_TEXT,
          prompt: SAMPLE_FREE_TEXT,
          systemInstruction: `Analyst context for ${SAMPLE_EMAIL}`,
        },
      }),
    });
    assert.equal(chatRes.status, 200);
    assert.equal(capturedCalls.length, 2);
    assertNoRawPii(capturedCalls[1].contents, 'geminiRoutes.chat');
    assert.equal(
      String(capturedCalls[1].config?.systemInstruction ?? '').includes(SAMPLE_EMAIL),
      false,
    );

    // 3. insights
    const insightsRes = await fetch(`${baseUrl}/api/gemini`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: 'Bearer valid-token',
      },
      body: JSON.stringify({
        action: 'insights',
        payload: { prompt: SAMPLE_FREE_TEXT },
      }),
    });
    assert.equal(insightsRes.status, 200);
    assert.equal(capturedCalls.length, 3);
    assertNoRawPii(capturedCalls[2].contents, 'geminiRoutes.insights');

    // 4. spatial-analyze
    const spatialRes = await fetch(`${baseUrl}/api/spatial-analyze`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        boundingBox: [18.35, -34.05, 18.55, -33.85],
        activeLayerIds: ['zoning', SAMPLE_EMAIL],
        userPrompt: SAMPLE_FREE_TEXT,
      }),
    });
    assert.equal(spatialRes.status, 200);
    assert.equal(capturedCalls.length, 4);
    assertNoRawPii(capturedCalls[3].contents, 'geminiRoutes.spatial-analyze');
  } finally {
    server.close();
    if (prevKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = prevKey;
  }
});

test('areaSummaryRoutes.ts redacts SA IDs, emails, and phone numbers before generateSummary/generateContent', async () => {
  const capturedPrompts: string[] = [];

  const mockDb = {
    collection: () => ({
      doc: () => ({
        get: async () => ({ exists: false, data: () => undefined }),
        set: async () => {},
      }),
    }),
  } as unknown as Firestore;

  const testAreaSummaryLimiter = rateLimit({
    windowMs: 60_000,
    max: 1000,
    standardHeaders: false,
    legacyHeaders: false,
    validate: { trustProxy: false, forwardedHeader: false },
  });
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    (req as AuthedRequest).auth = {
      decodedToken: { uid: 'user-1', tenantId: 'tenant-1' },
      identity: {
        uid: 'user-1',
        tenantId: 'tenant-1',
        role: 'standard_user',
        email: 'u@example.com',
        isSuperAdmin: false,
      },
    } as unknown as AuthedRequest['auth'];
    next();
  });
  app.post(
    '/api/analytics/area-summary',
    testAreaSummaryLimiter,
    createAreaSummaryHandler({
      getDb: () => mockDb,
      getBigQueryClient: () => ({
        query: async () => [[{ feature_count: 3, types: SAMPLE_FREE_TEXT }]],
      }),
      setBigQueryClient: () => {},
      getGeminiApiKey: () => 'offline-test-key',
      getEarthEngineApiKey: () => undefined,
      generateSummary: async ({ prompt }) => {
        capturedPrompts.push(prompt);
        return 'Scrubbed summary.';
      },
      increment: (n) => n,
    }),
  );

  const server = await new Promise<http.Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const port = (server.address() as { port: number }).port;

  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/analytics/area-summary`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ bbox: [18.35, -34.05, 18.55, -33.85] }),
    });
    assert.equal(res.status, 200);
    assert.equal(capturedPrompts.length, 1);
    assertNoRawPii(capturedPrompts[0], 'areaSummaryRoutes');
  } finally {
    server.close();
  }
});

test('llmPlanner.ts redacts SA IDs, emails, and phone numbers before generateContent', async () => {
  const capturedPrompts: string[] = [];

  const plan = await planWithLlm(
    {
      query: SAMPLE_FREE_TEXT,
      center: [18.42, -33.92],
      suburb: `Sea Point (${SAMPLE_EMAIL})`,
    },
    'offline-test-key',
    undefined,
    {
      generateContent: async ({ contents }) => {
        capturedPrompts.push(contents);
        return {
          text: JSON.stringify({
            intent: 'zoning_at_point',
            query: 'Check zoning for Erf 1042',
            steps: [
              {
                stepId: '1',
                toolName: 'cct_zoning',
                rationale: 'Fetch zoning',
                input: { lngLat: [18.42, -33.92] },
              },
              {
                stepId: '2',
                toolName: 'evidence_compile',
                rationale: 'Compile evidence',
                input: { items: [], notes: 'Done' },
              },
            ],
          }),
        };
      },
    },
  );

  assert.ok(plan, 'expected validated AgentPlan');
  assert.equal(capturedPrompts.length, 1);
  assertNoRawPii(capturedPrompts[0], 'llmPlanner');
});

test('functions/src/gisAgent.ts redacts SA IDs, emails, phone numbers, and omits safeUserId before generateContent', async () => {
  const capturedPrompts: string[] = [];
  const state = { statusCode: 200, jsonBody: undefined as unknown };
  const res: GisAgentResponse = {
    status(code: number) {
      state.statusCode = code;
      return res;
    },
    send() {
      return res;
    },
    json(body: unknown) {
      state.jsonBody = body;
      return res;
    },
  };

  const deps: GisAgentDeps = {
    verifyIdToken: async () => ({ uid: 'secret-user-uid-999', tenantId: 'tenant-1' }),
    createReportDoc: () => ({
      id: 'report-popia-1',
      set: async () => {},
      update: async () => {},
    }),
    serverTimestamp: () => 'TS',
    generateContent: async (prompt: string) => {
      capturedPrompts.push(prompt);
      return 'Spatial recommendation.';
    },
  };

  await handleGisAgentRequest(
    {
      method: 'POST',
      headers: { authorization: 'Bearer valid-jwt' },
      body: { query: SAMPLE_FREE_TEXT },
    },
    res,
    deps,
  );

  await new Promise((r) => setTimeout(r, 20));

  assert.equal(state.statusCode, 200);
  assert.equal(capturedPrompts.length, 1);
  assertNoRawPii(capturedPrompts[0], 'functions/src/gisAgent');
  assert.equal(
    capturedPrompts[0].includes('secret-user-uid-999'),
    false,
    'gisAgent must not leak safeUserId into outbound Gemini prompt',
  );
});

test('src/lib/firebaseAi.ts strictly uses InferenceMode.ONLY_ON_DEVICE and never invokes cloud Gemini directly from browser', () => {
  const cfg = buildOnDeviceModelConfig();
  assert.equal(cfg.mode, InferenceMode.ONLY_ON_DEVICE);
  assert.equal('inCloudParams' in cfg, false, 'buildOnDeviceModelConfig must not include inCloudParams');

  const source = fs.readFileSync(path.resolve('src/lib/firebaseAi.ts'), 'utf8');

  assert.equal(
    source.includes('InferenceMode.ONLY_ON_DEVICE'),
    true,
    'firebaseAi.ts must use InferenceMode.ONLY_ON_DEVICE',
  );
  assert.equal(
    source.includes('InferenceMode.PREFER_ON_DEVICE'),
    false,
    'firebaseAi.ts must not use InferenceMode.PREFER_ON_DEVICE',
  );
  assert.equal(
    source.includes('InferenceMode.ONLY_IN_CLOUD'),
    false,
    'firebaseAi.ts must not use InferenceMode.ONLY_IN_CLOUD',
  );
  assert.equal(
    source.includes('inCloudParams'),
    false,
    'firebaseAi.ts must not configure inCloudParams for direct cloud Gemini calls',
  );
});

test('scrubLlmPayload, functions/src/popiaScrubber, and scrubObject strip prototype-pollution keys safely', () => {
  const rawJson =
    '{"__proto__":{"polluted":true},"constructor":{"bad":1},"prototype":{"bad":2},"erf":"1042","note":"Call 0821234567"}';

  const cleaned = scrubLlmPayload(JSON.parse(rawJson)) as Record<string, unknown>;
  assert.equal(Object.getPrototypeOf(cleaned), Object.prototype);
  assert.equal((cleaned as { polluted?: unknown }).polluted, undefined);
  assert.equal(Object.prototype.hasOwnProperty.call(cleaned, '__proto__'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(cleaned, 'constructor'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(cleaned, 'prototype'), false);
  assert.equal(cleaned.erf, '1042');
  assert.equal(cleaned.note, 'Call [REDACTED_PHONE]');

  const fnCleaned = functionsScrubLlmPayload(JSON.parse(rawJson)) as Record<string, unknown>;
  assert.equal(Object.getPrototypeOf(fnCleaned), Object.prototype);
  assert.equal((fnCleaned as { polluted?: unknown }).polluted, undefined);
  assert.deepEqual(fnCleaned, cleaned);

  const inPlacePayload = JSON.parse(
    '{"__proto__":"0821234567","constructor":"test@example.com","prototype":"8001015009087","erf":"1042","note":"Call 0821234567"}',
  ) as Record<string, unknown>;
  const scrubbed = scrubObject(inPlacePayload);
  assert.equal(Object.getPrototypeOf(scrubbed), Object.prototype);
  assert.equal(Object.prototype.hasOwnProperty.call(scrubbed, '__proto__'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(scrubbed, 'constructor'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(scrubbed, 'prototype'), false);
  assert.equal(scrubbed.erf, '1042');
  assert.equal(scrubbed.note, 'Call [REDACTED_PHONE]');

  // Cyclic and shared non-cyclic references terminate safely without losing shared data.
  const shared = { suburb: 'Claremont', note: 'Email owner@example.co.za' };
  const cyclic: Record<string, unknown> = { first: shared, second: shared };
  cyclic.self = cyclic;
  const scrubbedCyclic = scrubLlmPayload(cyclic) as Record<string, unknown>;
  assert.deepEqual(scrubbedCyclic.first, { suburb: 'Claremont', note: 'Email [REDACTED_EMAIL]' });
  assert.deepEqual(scrubbedCyclic.second, { suburb: 'Claremont', note: 'Email [REDACTED_EMAIL]' });
  assert.equal(scrubbedCyclic.self, '[Circular]');
});

test('POPIA scrubber modules contain no dynamic property-write sinks (CodeQL remote-property-injection)', () => {
  const scrubberPaths = [
    'src/utils/popiaScrubber.ts',
    'functions/src/popiaScrubber.ts',
    'src/server/middleware/llmPayloadScrubber.ts',
  ];

  for (const relPath of scrubberPaths) {
    const absPath = path.resolve(process.cwd(), relPath);
    const source = fs.readFileSync(absPath, 'utf8');
    // Strip block comments before checking executable code for dynamic property writes
    const code = source.replace(/\/\*[\s\S]*?\*\//g, '');
    assert.equal(
      /\bObject\.defineProperty\s*\(/.test(code),
      false,
      `${relPath} must not use Object.defineProperty (CodeQL js/remote-property-injection sink)`,
    );
    assert.equal(
      /\bdelete\s+[A-Za-z_$][\w$]*\s*\[/.test(code),
      false,
      `${relPath} must not use dynamic delete obj[key] (CodeQL js/remote-property-injection sink)`,
    );
    assert.equal(
      /\bReflect\.(?:set|deleteProperty|defineProperty)\s*\(/.test(code),
      false,
      `${relPath} must not use Reflect dynamic property writes`,
    );
  }
});
