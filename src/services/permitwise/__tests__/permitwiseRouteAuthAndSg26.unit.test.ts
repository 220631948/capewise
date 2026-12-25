/**
 * ============================================================
 * FILE: src/services/permitwise/__tests__/permitwiseRouteAuthAndSg26.unit.test.ts
 * PURPOSE:
 *   Unit tests verifying the canonical SG26 helper (sg26.ts), cross-service
 *   isValidSg26 re-exports and demo-fixture isolation, and the shared
 *   PermitWise route authentication helper (permitwiseRouteAuth.ts).
 *
 * RESPONSIBILITIES:
 *   - Verify canonical 18-26 character SG26 bounds and normalizeSg26 behavior
 *   - Verify PermitwiseJobService and StatutoryCurrencyService accept 18-20 char SG26 codes
 *   - Verify OpportunityScoringService accepts WCGP demo IDs while sibling services reject them
 *   - Verify resolvePermitwiseRouteAuth required and optional modes, middleware reuse,
 *     and custom per-route HTTP response contracts
 *
 * ARCHITECTURE ROLE:
 *   Regression test suite for shared PermitWise auth and SG26 validation helpers.
 *
 * KEY ELEMENTS:
 *   - sg26.ts unit tests
 *   - Cross-service isValidSg26 parity tests
 *   - resolvePermitwiseRouteAuth required/optional mode tests
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ../sg26
 *   - ../permitwiseRouteAuth
 *   - ../PermitFeasibilityService, ../DepartureDeltaService, ../StatutoryHardBlockerService
 *   - ../OpportunityScoringService, ../PermitwiseJobService, ../StatutoryCurrencyService
 *   - ../../spatial/EnvironmentalHazardService
 *
 * DATA FLOW:
 *   Input: Synthetic SG26 strings, mock req/res objects, and injected auth deps
 *   Output: Node test runner pass/fail assertions
 *
 * CHANGE NOTES:
 *   - Runs without Firebase credentials or live Express server.
 *
 * AI AGENT NOTES:
 *   - Keep tests free of top-level Firebase initialization.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { isValidSg26 as canonicalIsValidSg26, normalizeSg26 } from '../sg26';
import {
  resolvePermitwiseRouteAuth,
  type PermitwiseRouteAuthResponse,
} from '../permitwiseRouteAuth';
import { isValidSg26 as feasibilityIsValidSg26 } from '../PermitFeasibilityService';
import { isValidSg26 as departureIsValidSg26 } from '../DepartureDeltaService';
import { isValidSg26 as blockerIsValidSg26 } from '../StatutoryHardBlockerService';
import { isValidSg26 as opportunityIsValidSg26 } from '../OpportunityScoringService';
import {
  isValidSg26 as jobIsValidSg26,
  PermitwiseJobService,
  MemoryPermitwiseJobStore,
} from '../PermitwiseJobService';
import { handleSchemeCurrencyRequest } from '../StatutoryCurrencyService';
import { isValidSg26 as hazardIsValidSg26 } from '../../spatial/EnvironmentalHazardService';

function createMockRes() {
  let statusCode = 0;
  let body: Record<string, unknown> | null = null;
  const res: PermitwiseRouteAuthResponse = {
    status(code: number) {
      statusCode = code;
      return {
        json(payload: Record<string, unknown>) {
          body = payload;
          return payload;
        },
      };
    },
    json(payload: Record<string, unknown>) {
      body = payload;
      return payload;
    },
  };
  return {
    res,
    getStatus: () => statusCode,
    getBody: () => body,
  };
}

describe('sg26 canonical helper and cross-service parity', () => {
  it('normalizeSg26 trims whitespace and uppercases valid strings', () => {
    assert.strictEqual(normalizeSg26('  c01600070000102900  '), 'C01600070000102900');
    assert.strictEqual(normalizeSg26(''), '');
    assert.strictEqual(normalizeSg26(null as unknown as string), '');
  });

  it('canonical isValidSg26 enforces 18-26 alphanumeric bounds', () => {
    assert.strictEqual(canonicalIsValidSg26('C01600070000102900'), true, '18 chars');
    assert.strictEqual(canonicalIsValidSg26('C016000700001029000'), true, '19 chars');
    assert.strictEqual(canonicalIsValidSg26('C0160007000010290000'), true, '20 chars');
    assert.strictEqual(canonicalIsValidSg26('C01600070000102900000'), true, '21 chars');
    assert.strictEqual(canonicalIsValidSg26('C0160007000010290000000000'), true, '26 chars');
    assert.strictEqual(
      canonicalIsValidSg26('  c01600070000102900  '),
      true,
      'trimmed lowercase 18 chars'
    );

    assert.strictEqual(canonicalIsValidSg26('C0160007000010290'), false, '17 chars rejected');
    assert.strictEqual(
      canonicalIsValidSg26('C01600070000102900000000001'),
      false,
      '27 chars rejected'
    );
    assert.strictEqual(canonicalIsValidSg26('C016-0007-00001029'), false, 'punctuation rejected');
    assert.strictEqual(canonicalIsValidSg26(''), false);
    assert.strictEqual(canonicalIsValidSg26('   '), false);
  });

  it('canonical isValidSg26 only allows WCGP demo fixture IDs when opted in', () => {
    assert.strictEqual(canonicalIsValidSg26('WCGP-123'), false);
    assert.strictEqual(canonicalIsValidSg26('WCGP-123', { allowDemoFixtureId: true }), true);
    assert.strictEqual(canonicalIsValidSg26('  wcgp-42  ', { allowDemoFixtureId: true }), true);
    assert.strictEqual(canonicalIsValidSg26('WCGP-ABC', { allowDemoFixtureId: true }), false);
    assert.strictEqual(canonicalIsValidSg26('WCGP-', { allowDemoFixtureId: true }), false);
  });

  it('PermitwiseJobService.isValidSg26 accepts 18-20 char SG26 codes and rejects <18 or >26', () => {
    assert.strictEqual(jobIsValidSg26('C01600070000102900'), true, '18 chars accepted');
    assert.strictEqual(jobIsValidSg26('C016000700001029000'), true, '19 chars accepted');
    assert.strictEqual(jobIsValidSg26('C0160007000010290000'), true, '20 chars accepted');
    assert.strictEqual(jobIsValidSg26('C0160007000010290000000000'), true, '26 chars accepted');
    assert.strictEqual(jobIsValidSg26('C0160007000010290'), false, '17 chars rejected');
    assert.strictEqual(jobIsValidSg26('C01600070000102900000000001'), false, '27 chars rejected');
  });

  it('PermitwiseJobService.enqueueJob and StatutoryCurrencyService accept 18-char SG26 codes', async () => {
    const store = new MemoryPermitwiseJobStore();
    const enqueueResult = await PermitwiseJobService.enqueueJob(
      {
        tenantId: 'tenant-18',
        userId: 'user-18',
        sg26: 'C01600070000102900',
      },
      { store, autoProcessAsync: false }
    );
    assert.strictEqual(enqueueResult.status, 'ACCEPTED');

    const mock = createMockRes();
    await handleSchemeCurrencyRequest(
      {
        params: { sg26: 'C01600070000102900' },
        query: {},
      },
      mock.res as Parameters<typeof handleSchemeCurrencyRequest>[1]
    );
    assert.strictEqual(mock.getStatus(), 200);
    assert.strictEqual(mock.getBody()?.success, true);
  });

  it('OpportunityScoringService.isValidSg26 accepts WCGP-123 while sibling services reject it', () => {
    assert.strictEqual(opportunityIsValidSg26('WCGP-123'), true);
    assert.strictEqual(opportunityIsValidSg26('wcgp-999'), true);

    assert.strictEqual(feasibilityIsValidSg26('WCGP-123'), false);
    assert.strictEqual(departureIsValidSg26('WCGP-123'), false);
    assert.strictEqual(blockerIsValidSg26('WCGP-123'), false);
    assert.strictEqual(jobIsValidSg26('WCGP-123'), false);
    assert.strictEqual(hazardIsValidSg26('WCGP-123'), false);
  });
});

describe('resolvePermitwiseRouteAuth', () => {
  it('reuses middleware req.auth.decodedToken.uid without calling verifyToken or adminApp', async () => {
    let verifyCalled = false;
    const mock = createMockRes();
    const result = await resolvePermitwiseRouteAuth(
      {
        headers: {},
        auth: { decodedToken: { uid: 'mw-uid-1' } },
      },
      mock.res,
      {
        verifyToken: async () => {
          verifyCalled = true;
          return { uid: 'other' };
        },
      },
      { mode: 'required' }
    );

    assert.deepStrictEqual(result, { ok: true, authenticated: true, uid: 'mw-uid-1' });
    assert.strictEqual(verifyCalled, false);
    assert.strictEqual(mock.getStatus(), 0);
  });

  it('handles capitalized Authorization header and verifies via deps.verifyToken', async () => {
    const mock = createMockRes();
    const result = await resolvePermitwiseRouteAuth(
      {
        headers: { Authorization: 'Bearer valid-tok' },
      },
      mock.res,
      {
        verifyToken: async (token) => (token === 'valid-tok' ? { uid: 'verified-uid' } : null),
      },
      { mode: 'required' }
    );

    assert.deepStrictEqual(result, { ok: true, authenticated: true, uid: 'verified-uid' });
    assert.strictEqual(mock.getStatus(), 0);
  });

  it('required mode rejects missing token with 401 and unconfigured auth with 500 by default', async () => {
    const missingMock = createMockRes();
    const missingResult = await resolvePermitwiseRouteAuth(
      { headers: {} },
      missingMock.res,
      undefined,
      { mode: 'required' }
    );
    assert.deepStrictEqual(missingResult, { ok: false, authenticated: false });
    assert.strictEqual(missingMock.getStatus(), 401);
    assert.deepStrictEqual(missingMock.getBody(), {
      success: false,
      error: 'Authentication required. Missing or malformed Bearer authorization token.',
      code: 'UNAUTHENTICATED',
    });

    const unconfigMock = createMockRes();
    const unconfigResult = await resolvePermitwiseRouteAuth(
      { headers: { authorization: 'Bearer some-tok' } },
      unconfigMock.res,
      undefined,
      { mode: 'required' }
    );
    assert.deepStrictEqual(unconfigResult, { ok: false, authenticated: false });
    assert.strictEqual(unconfigMock.getStatus(), 500);
    assert.deepStrictEqual(unconfigMock.getBody(), {
      success: false,
      error: 'Auth provider unavailable. Verification dependencies not configured.',
      code: 'AUTH_PROVIDER_UNAVAILABLE',
    });
  });

  it('required mode respects includeSuccessField: false and custom unconfigured 401 contract', async () => {
    const mock = createMockRes();
    const result = await resolvePermitwiseRouteAuth(
      { headers: { authorization: 'Bearer some-tok' } },
      mock.res,
      undefined,
      {
        mode: 'required',
        includeSuccessField: false,
        responses: {
          unconfiguredProvider: {
            status: 401,
            code: 'UNAUTHENTICATED',
            error: 'Authentication provider unconfigured',
          },
        },
      }
    );

    assert.deepStrictEqual(result, { ok: false, authenticated: false });
    assert.strictEqual(mock.getStatus(), 401);
    assert.deepStrictEqual(mock.getBody(), {
      error: 'Authentication provider unconfigured',
      code: 'UNAUTHENTICATED',
    });
    assert.strictEqual('success' in (mock.getBody() ?? {}), false);
  });

  it('optional mode allows guest fallback on missing token or unconfigured provider, but returns 401 on invalid token', async () => {
    const noTokenMock = createMockRes();
    const noTokenResult = await resolvePermitwiseRouteAuth(
      { headers: {} },
      noTokenMock.res,
      undefined,
      { mode: 'optional' }
    );
    assert.deepStrictEqual(noTokenResult, { ok: true, authenticated: false });
    assert.strictEqual(noTokenMock.getStatus(), 0);

    const unconfigMock = createMockRes();
    const unconfigResult = await resolvePermitwiseRouteAuth(
      { headers: { authorization: 'Bearer some-tok' } },
      unconfigMock.res,
      undefined,
      { mode: 'optional' }
    );
    assert.deepStrictEqual(unconfigResult, { ok: true, authenticated: false });
    assert.strictEqual(unconfigMock.getStatus(), 0);

    const invalidMock = createMockRes();
    const invalidResult = await resolvePermitwiseRouteAuth(
      { headers: { authorization: 'Bearer bad-tok' } },
      invalidMock.res,
      {
        verifyToken: async () => {
          throw new Error('expired');
        },
      },
      { mode: 'optional' }
    );
    assert.deepStrictEqual(invalidResult, { ok: false, authenticated: false });
    assert.strictEqual(invalidMock.getStatus(), 401);
    assert.deepStrictEqual(invalidMock.getBody(), {
      success: false,
      error: 'Invalid or expired Bearer authentication token',
      code: 'UNAUTHENTICATED',
    });
  });

  it('falls back to deps.adminApp.auth().verifyIdToken when verifyToken is absent', async () => {
    const mock = createMockRes();
    const result = await resolvePermitwiseRouteAuth(
      { headers: { authorization: 'Bearer admin-tok' } },
      mock.res,
      {
        adminApp: {
          auth: () => ({
            verifyIdToken: async (tok: string) =>
              tok === 'admin-tok' ? { uid: 'admin-uid-7' } : null,
          }),
        },
      },
      { mode: 'required' }
    );

    assert.deepStrictEqual(result, { ok: true, authenticated: true, uid: 'admin-uid-7' });
    assert.strictEqual(mock.getStatus(), 0);
  });
});
