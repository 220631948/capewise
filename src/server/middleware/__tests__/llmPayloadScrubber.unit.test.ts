/**
 * ============================================================
 * FILE: src/server/middleware/__tests__/llmPayloadScrubber.unit.test.ts
 * PURPOSE:
 *   Regression tests for upgraded POPIA scrubbing across scrubObject,
 *   fail-closed Express middleware (createPopiaScrubMiddleware /
 *   scrubAiRequestBody), geminiService.scrubParcelData, and all six
 *   previously bypassed AI call paths.
 *
 * RESPONSIBILITIES:
 *   - Verify scrubObject recursively strips all 11 SCRUB_KEYS and redacts
 *     SA IDs, emails, and formatted SA phone numbers in strings and arrays
 *   - Verify createPopiaScrubMiddleware scrubs req.body and fails closed
 *     with HTTP 500 when scrubbing throws
 *   - Verify geminiService.scrubParcelData strips all 11 SCRUB_KEYS recursively
 *     and scrubs nested free-text PII
 *   - Verify all six AI paths invoke POPIA scrubbing before calling Gemini
 *     and functions/src/gisAgent.ts omits safeUserId from the prompt
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered unit test executed under npm run test:all.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path
 *   - ../llmPayloadScrubber.ts
 *   - ../../../services/geminiService.ts
 *   - ../../routes/areaSummaryRoutes.ts
 *   - ../../../../functions/src/gisAgent.js
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created comprehensive POPIA scrubber & 6-path regression suite.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type { Request, Response } from 'express';
import {
  SCRUB_KEYS,
  createPopiaScrubMiddleware,
  scrubAiRequestBody,
  scrubObject,
} from '../llmPayloadScrubber.ts';
import { geminiService } from '../../../services/geminiService.ts';
import { createAreaSummaryHandler } from '../../routes/areaSummaryRoutes.ts';
import {
  handleGisAgentRequest,
  type GisAgentDeps,
  type GisAgentResponse,
} from '../../../../functions/src/gisAgent.js';

function readRepoFile(relPath: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8');
}

describe('scrubObject — recursive key deletion and free-text POPIA redaction', () => {
  it('deletes all 11 SCRUB_KEYS and redacts SA IDs, emails, and formatted SA phones in nested strings and arrays', () => {
    const payload = {
      prompt: 'Analyse Erf 42 for owner 8001015009087, email jan+test@example.co.za, cell 082 123 4567 or +27-21-555-1234',
      tags: ['SR1', 'Call 082-999-8888', 'Email owner@capewise.co.za'],
      parcel: {
        erfNumber: '42',
        sg21: 'C01600070001234500000',
        owner: 'Jan van der Merwe',
        ownerName: 'Jan van der Merwe',
        ownerType: 'Private',
        ownershipCategory: 'Freehold',
        idNumber: '8001015009087',
        owner_id: 'uid-1',
        owner_email: 'jan@example.co.za',
        titleDeedNumber: 'T1234/2020',
        bondAmount: 850000,
        marketValue: 1800000,
        purchasePrice: 1500000,
        nested: {
          owner_email: 'hidden@example.co.za',
          notes: 'Contact +27 82 123 4567',
        },
      },
    };

    const cleaned = scrubObject(payload) as Record<string, any>;

    assert.equal(
      cleaned.prompt,
      'Analyse Erf 42 for owner [REDACTED_ID], email [REDACTED_EMAIL], cell [REDACTED_PHONE] or [REDACTED_PHONE]',
    );
    assert.deepEqual(cleaned.tags, [
      'SR1',
      'Call [REDACTED_PHONE]',
      'Email [REDACTED_EMAIL]',
    ]);

    for (const key of SCRUB_KEYS) {
      assert.equal(key in cleaned.parcel, false, `Expected ${key} to be deleted`);
    }
    assert.equal(cleaned.parcel.erfNumber, '42');
    assert.equal(cleaned.parcel.sg21, 'C01600070001234500000');
    assert.equal('owner_email' in cleaned.parcel.nested, false);
    assert.equal(cleaned.parcel.nested.notes, 'Contact [REDACTED_PHONE]');
  });

  it('preserves valid JSON when scrubbing stringified JSON payloads', () => {
    const rawJson = JSON.stringify({
      erf: '100',
      note: 'Reach owner@example.co.za on 082 123 4567 (ID 8001015009087)',
    });
    const scrubbed = scrubObject(rawJson);
    const parsed = JSON.parse(scrubbed);
    assert.equal(parsed.erf, '100');
    assert.equal(parsed.note, 'Reach [REDACTED_EMAIL] on [REDACTED_PHONE] (ID [REDACTED_ID])');
  });
});

describe('createPopiaScrubMiddleware / scrubAiRequestBody — fail-closed Express middleware', () => {
  it('scrubs req.body in place before calling next()', () => {
    const req = {
      body: {
        userPrompt: 'Check Erf 99 for 082 123 4567 / owner@example.co.za',
        parcel: { owner_email: 'owner@example.co.za', erfNumber: '99' },
      },
    } as unknown as Request;

    let nextCalled = false;
    let statusCode = 200;
    const res = {
      status(code: number) {
        statusCode = code;
        return res;
      },
      json() {
        return res;
      },
    } as unknown as Response;

    scrubAiRequestBody(req, res, () => {
      nextCalled = true;
    });

    assert.equal(nextCalled, true);
    assert.equal(statusCode, 200);
    assert.equal(req.body.userPrompt, 'Check Erf 99 for [REDACTED_PHONE] / [REDACTED_EMAIL]');
    assert.equal('owner_email' in req.body.parcel, false);
    assert.equal(req.body.parcel.erfNumber, '99');
  });

  it('fails closed with HTTP 500 and does not call next() when scrubbing throws', () => {
    const throwingMiddleware = createPopiaScrubMiddleware(() => {
      throw new Error('simulated scrubber failure');
    });

    const req = { body: { query: 'test' } } as unknown as Request;
    let nextCalled = false;
    let statusCode = 0;
    let jsonPayload: unknown = null;

    const res = {
      status(code: number) {
        statusCode = code;
        return res;
      },
      json(body: unknown) {
        jsonPayload = body;
        return res;
      },
    } as unknown as Response;

    throwingMiddleware(req, res, () => {
      nextCalled = true;
    });

    assert.equal(nextCalled, false);
    assert.equal(statusCode, 500);
    assert.deepEqual(jsonPayload, {
      error: 'Payload could not be sanitised; request rejected.',
    });
  });
});

describe('geminiService.scrubParcelData — recursive 11-key and free-text scrubber', () => {
  it('recursively removes all 11 SCRUB_KEYS and redacts free-text PII', () => {
    const parcel: Record<string, unknown> = {
      erfNumber: '777',
      owner: 'Pieter Botha',
      ownerName: 'Pieter Botha',
      ownerType: 'Trust',
      ownershipCategory: 'Freehold',
      idNumber: '8001015009087',
      owner_id: 'owner-uid-7',
      owner_email: 'pieter@example.co.za',
      titleDeedNumber: 'T777/2019',
      bondAmount: 2000000,
      marketValue: 4500000,
      purchasePrice: 3200000,
      description: 'Call +27 82 555 1234 or email info@example.co.za',
      nested: {
        titleDeedNumber: 'T888/2020',
        bondAmount: 100000,
        contactNote: 'ID 8001015009087',
      },
    };

    const cleaned = geminiService.scrubParcelData(parcel as any) as Record<string, any>;
    for (const key of SCRUB_KEYS) {
      assert.equal(key in cleaned, false, `scrubParcelData missed ${key}`);
    }
    assert.equal(cleaned.erfNumber, '777');
    assert.equal(cleaned.description, 'Call [REDACTED PHONE] or email [REDACTED EMAIL]');
    assert.equal('titleDeedNumber' in cleaned.nested, false);
    assert.equal('bondAmount' in cleaned.nested, false);
    assert.equal(cleaned.nested.contactNote, 'ID [REDACTED ID]');
  });
});

describe('All six previously bypassed AI paths enforce POPIA scrubbing', () => {
  it('server.ts mounts scrubAiRequestBody on all AI routes and scrubs /api/gisAgent prompt', () => {
    const serverSrc = readRepoFile('server.ts');
    assert.match(serverSrc, /app\.post\(\s*'\/api\/gemini',\s*geminiLimiter,\s*scrubAiRequestBody,/);
    assert.match(serverSrc, /app\.post\(\s*'\/api\/spatial-analyze',\s*geminiLimiter,\s*requireAuth\(\),\s*scrubAiRequestBody,/);
    assert.match(serverSrc, /app\.post\(\s*'\/api\/gisAgent',\s*mapsLimiter,\s*requireAuth\(\),\s*scrubAiRequestBody,/);
    assert.match(serverSrc, /app\.post\(\s*'\/api\/agent\/run',\s*geminiLimiter,\s*requireAuth\(\),\s*scrubAiRequestBody,/);
    assert.match(serverSrc, /app\.post\(\s*'\/api\/agent\/stream',\s*geminiLimiter,\s*requireAuth\(\),\s*scrubAiRequestBody,/);
    assert.match(
      serverSrc,
      /app\.post\(\s*\n\s*'\/api\/analytics\/area-summary',\s*\n\s*geminiLimiter,\s*\n\s*requireAuth\(\),\s*\n\s*scrubAiRequestBody,/,
    );
    assert.match(serverSrc, /const scrubbedQuery = scrubPopiaText\(safeQuery, SERVER_POPIA_PROFILE\)/);
  });

  it('functions/src/gisAgent.ts scrubs PII from query and never sends safeUserId to Gemini', async () => {
    let capturedPrompt = '';
    const deps: GisAgentDeps = {
      verifyIdToken: async () => ({ uid: 'secret-user-uid-999', tenantId: 'tenant-1' }),
      createReportDoc: () => ({
        id: 'rep-1',
        set: async () => undefined,
        update: async () => undefined,
      }),
      serverTimestamp: () => 'TS',
      generateContent: async (prompt: string) => {
        capturedPrompt = prompt;
        return 'ok';
      },
    };

    const res: GisAgentResponse = {
      status() { return res; },
      send() { return res; },
      json() { return res; },
    };

    await handleGisAgentRequest(
      {
        method: 'POST',
        headers: { authorization: 'Bearer valid-token' },
        body: {
          query: 'Check Erf 12 for 8001015009087, owner@example.co.za, 082 123 4567',
        },
      },
      res,
      deps,
    );

    await new Promise((r) => setTimeout(r, 20));

    assert.ok(capturedPrompt.length > 0, 'Expected generateContent to be invoked');
    assert.ok(!capturedPrompt.includes('secret-user-uid-999'), 'safeUserId must not be sent to Gemini');
    assert.ok(!capturedPrompt.includes('8001015009087'), 'SA ID must be redacted before Gemini');
    assert.ok(!capturedPrompt.includes('owner@example.co.za'), 'email must be redacted before Gemini');
    assert.ok(!capturedPrompt.includes('082 123 4567'), 'formatted SA phone must be redacted before Gemini');
    assert.ok(capturedPrompt.includes('[REDACTED_ID]'));
    assert.ok(capturedPrompt.includes('[REDACTED_EMAIL]'));
    assert.ok(capturedPrompt.includes('[REDACTED_PHONE]'));
  });

  it('areaSummaryRoutes.ts scrubs prompts before calling generateSummary', async () => {
    let capturedPrompt = '';
    const fakeDb = {
      collection: () => ({
        doc: () => ({
          get: async () => ({ exists: true, data: () => ({ count: 0, tier: 'pro', dailyLimit: 500 }) }),
          set: async () => undefined,
        }),
      }),
    } as any;

    const handler = createAreaSummaryHandler({
      getDb: () => fakeDb,
      getBigQueryClient: () => ({
        query: async () => [[{ feature_count: 3, types: 'contact owner@example.co.za 082-123-4567' }]],
      }),
      setBigQueryClient: () => undefined,
      getGeminiApiKey: () => 'test-key',
      getEarthEngineApiKey: () => undefined,
      generateSummary: async ({ prompt }) => {
        capturedPrompt = prompt;
        return 'summary';
      },
    });

    let statusCode = 200;
    const req = {
      body: { bbox: [18.4, -33.95, 18.45, -33.9] },
      auth: { identity: { tenantId: 'tenant-1', uid: 'u-1' }, decodedToken: { uid: 'u-1' } },
    } as unknown as Request;
    const res = {
      status(code: number) { statusCode = code; return res; },
      json() { return res; },
    } as unknown as Response;

    await (handler as (req: Request, res: Response) => unknown)(req, res);

    assert.equal(statusCode, 200);
    assert.ok(!capturedPrompt.includes('owner@example.co.za'));
    assert.ok(!capturedPrompt.includes('082-123-4567'));
    assert.ok(capturedPrompt.includes('[REDACTED_EMAIL]'));
    assert.ok(capturedPrompt.includes('[REDACTED_PHONE]'));
  });

  it('geminiRoutes.ts, llmPlanner.ts, and firebaseAi.ts all call scrubPopiaText before Gemini SDK calls', () => {
    const geminiRoutesSrc = readRepoFile('src/server/routes/geminiRoutes.ts');
    const spatialIdx = geminiRoutesSrc.indexOf('export function createSpatialAnalyzeHandler');
    const spatialSrc = geminiRoutesSrc.slice(spatialIdx);
    assert.ok(
      spatialSrc.indexOf('scrubPopiaText(') >= 0 &&
        spatialSrc.indexOf('scrubPopiaText(') < spatialSrc.indexOf('generateContent'),
      'createSpatialAnalyzeHandler must scrub before generateContent',
    );

    const plannerSrc = readRepoFile('src/agent-core/planner/llmPlanner.ts');
    assert.ok(
      plannerSrc.indexOf('scrubPopiaText(') >= 0 &&
        plannerSrc.indexOf('scrubPopiaText(') < plannerSrc.indexOf('generateContent'),
      'llmPlanner.ts must scrub before generateContent',
    );

    const firebaseAiSrc = readRepoFile('src/lib/firebaseAi.ts');
    assert.ok(
      firebaseAiSrc.includes('model.generateContent(scrubbedPrompt)'),
      'firebaseAi.ts must pass scrubbedPrompt to generateContent',
    );
    assert.ok(
      firebaseAiSrc.includes('model.generateContentStream(scrubbedPrompt)'),
      'firebaseAi.ts must pass scrubbedPrompt to generateContentStream',
    );
  });
});
