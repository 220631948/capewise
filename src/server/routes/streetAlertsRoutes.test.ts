/**
 * ============================================================
 * FILE: src/server/routes/streetAlertsRoutes.test.ts
 * PURPOSE:
 *   Unit and HTTP integration tests for `GET /api/public/street-alerts`
 *   and `streetAlertsService.ts`:
 *   - Short-TTL suburb caching avoids duplicate upstream CoCT ArcGIS calls
 *   - Strict PII stripping removes emails, phone numbers, and SA ID numbers
 *   - Erf query filtering and invalid erf HTTP 400 rejection
 *   - Rate limiting enforces HTTP 429 on excessive anonymous requests
 *   - Upstream timeouts/errors degrade gracefully with `upstreamUnavailable: true`
 *
 * ARCHITECTURE ROLE:
 *   Automated route & service contract test for public /street-alerts funnel.
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Initial test suite for public street-alerts preview endpoint.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';
import { rateLimit } from 'express-rate-limit';
import { createStreetAlertsRouter } from './streetAlertsRoutes.ts';
import {
  createStreetAlertsCache,
  sanitizePublicText,
} from '../services/streetAlertsService.ts';

async function withTestServer(
  router: express.Router,
  fn: (baseUrl: string) => Promise<void>,
): Promise<void> {
  const app = express();
  app.use(router);
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  try {
    await fn(baseUrl);
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve())),
    );
  }
}

describe('GET /api/public/street-alerts', () => {
  it('strips personal information, returns cached previews on repeat calls, and filters by erf', async () => {
    let fetchCalls = 0;
    const fetchImpl = (async (input: RequestInfo | URL) => {
      fetchCalls += 1;
      const url = String(input);
      if (url.includes('Building_Plan_Approvals')) {
        return new Response(
          JSON.stringify({
            features: [
              {
                attributes: {
                  Case_ID: 'BP-2026-501',
                  ERF_Number: '1234',
                  Suburb: 'SEA POINT',
                  Case_Type: 'Additions',
                  Type_of_Work_Description:
                    'Second dwelling contact owner@example.com or +27 82 555 1234 ID 8501015009087',
                  Approval_Date: '2026-12-10',
                  Area_of_New_Work: 68,
                  Owner_Name: 'John Private Owner',
                },
              },
              {
                attributes: {
                  Case_ID: 'BP-2026-502',
                  ERF_Number: '9999',
                  Suburb: 'SEA POINT',
                  Case_Type: 'New Building',
                  Type_of_Work_Description: 'Residential block',
                  Approval_Date: '2026-12-08',
                },
              },
            ],
          }),
          { status: 200 },
        );
      }
      return new Response(
        JSON.stringify({
          type: 'FeatureCollection',
          features: [
            {
              type: 'Feature',
              id: 7,
              properties: {
                OBJECTID: 7,
                PRTY_NMBR: '1234',
                OFC_SBRB_NAME: 'SEA POINT',
                ZONING_CODE: 'GR4',
                INT_ZONE_DESC: 'General Residential 4',
                OWNER_EMAIL: 'secret@owner.co.za',
              },
            },
          ],
        }),
        { status: 200 },
      );
    }) as typeof fetch;

    const cache = createStreetAlertsCache(60_000, 50);
    const router = createStreetAlertsRouter({
      fetchImpl,
      cache,
      now: () => new Date('2026-12-29T10:00:00.000Z'),
    });

    await withTestServer(router, async (baseUrl) => {
      // First call -> live fetch (2 upstream calls: building plans + zoning)
      const res1 = await fetch(`${baseUrl}/api/public/street-alerts?suburb=Sea+Point&erf=1234`);
      assert.equal(res1.status, 200);
      const body1 = (await res1.json()) as {
        cached: boolean;
        upstreamUnavailable: boolean;
        items: Array<Record<string, unknown>>;
        attribution: string;
        advisoryNotice: string;
        privacyNotice: string;
      };

      assert.equal(body1.cached, false);
      assert.equal(body1.upstreamUnavailable, false);
      assert.equal(body1.items.length, 2);
      assert.equal(fetchCalls, 2);

      // Verify zero PII in serialized response
      const serialized = JSON.stringify(body1);
      assert.ok(!serialized.includes('owner@example.com'), 'Email must be scrubbed');
      assert.ok(!serialized.includes('secret@owner.co.za'), 'Owner email must never be projected');
      assert.ok(!serialized.includes('John Private Owner'), 'Owner name must never be projected');
      assert.ok(!serialized.includes('+27 82 555 1234'), 'Phone number must be scrubbed');
      assert.ok(!serialized.includes('8501015009087'), 'SA ID number must be scrubbed');
      assert.ok(body1.attribution.includes('City of Cape Town Open Data'));
      assert.ok(body1.advisoryNotice.includes('Advisory preview only'));

      // Second identical call -> served from short-TTL cache with 0 extra upstream calls
      const res2 = await fetch(`${baseUrl}/api/public/street-alerts?suburb=Sea+Point&erf=1234`);
      assert.equal(res2.status, 200);
      const body2 = (await res2.json()) as { cached: boolean; items: unknown[] };
      assert.equal(body2.cached, true);
      assert.equal(body2.items.length, 2);
      assert.equal(fetchCalls, 2);

      // Invalid erf characters -> 400
      const badRes = await fetch(`${baseUrl}/api/public/street-alerts?erf=1234;DROP`);
      assert.equal(badRes.status, 400);
    });
  });

  it('degrades gracefully when upstream CoCT registers time out or fail and enforces rate limiting', async () => {
    const failingFetch = (async () => {
      const err = new Error('Timed out');
      err.name = 'AbortError';
      throw err;
    }) as typeof fetch;

    const router = createStreetAlertsRouter({
      fetchImpl: failingFetch,
      cache: createStreetAlertsCache(60_000, 10),
      rateLimiter: rateLimit({
        windowMs: 60_000,
        max: 2,
        standardHeaders: true,
        legacyHeaders: false,
        message: { code: 'RATE_LIMITED', error: 'Rate limit exceeded' },
      }),
    });

    await withTestServer(router, async (baseUrl) => {
      const res1 = await fetch(`${baseUrl}/api/public/street-alerts?suburb=Camps+Bay`);
      assert.equal(res1.status, 200);
      const body1 = (await res1.json()) as { upstreamUnavailable: boolean; items: unknown[] };
      assert.equal(body1.upstreamUnavailable, true);
      assert.equal(body1.items.length, 0);

      const res2 = await fetch(`${baseUrl}/api/public/street-alerts?suburb=Camps+Bay`);
      assert.equal(res2.status, 200);

      // 3rd request hits rate limiter -> 429
      const res3 = await fetch(`${baseUrl}/api/public/street-alerts?suburb=Camps+Bay`);
      assert.equal(res3.status, 429);
    });
  });

  it('sanitizePublicText strips emails, phone numbers, and 13-digit IDs', () => {
    const cleaned = sanitizePublicText('Call 082-123-4567 or test@domain.co.za ref 9001015009081');
    assert.ok(!cleaned.includes('082-123-4567'));
    assert.ok(!cleaned.includes('test@domain.co.za'));
    assert.ok(!cleaned.includes('9001015009081'));
  });
});
