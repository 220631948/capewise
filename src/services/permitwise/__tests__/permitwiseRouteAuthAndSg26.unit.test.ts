/**
 * ============================================================
 * FILE: src/services/permitwise/__tests__/permitwiseRouteAuthAndSg26.unit.test.ts
 * PURPOSE:
 *   Unit tests for the shared PermitWise SG26 validator/normalizer (sg26.ts),
 *   shared route Bearer auth helper (permitwiseRouteAuth.ts), and cross-service
 *   isValidSg26 delegation parity across all five previous definition sites.
 *
 * RESPONSIBILITIES:
 *   - Verify canonical 18-26 character SG26 bounds and normalization
 *   - Verify PermitwiseJobService.isValidSg26 accepts 18-20 character codes
 *     and rejects <18 or >26 character codes
 *   - Verify OpportunityScoringService.isValidSg26 accepts WCGP-123 demo
 *     fixture IDs while the other four services reject them
 *   - Verify resolvePermitwiseRouteAuth in required and optional modes,
 *     middleware uid short-circuiting, Bearer extraction, and error contracts
 *
 * ARCHITECTURE ROLE:
 *   Node test suite validating shared PermitWise auth and SG26 helpers
 *   without Firebase credentials or a running Express server.
 *
 * KEY ELEMENTS:
 *   - SG26 canonical validation & cross-service parity tests
 *   - resolvePermitwiseRouteAuth required/optional mode tests
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ../sg26
 *   - ../permitwiseRouteAuth
 *   - ../PermitFeasibilityService
 *   - ../StatutoryHardBlockerService
 *   - ../OpportunityScoringService
 *   - ../PermitwiseJobService
 *   - ../../spatial/EnvironmentalHazardService
 *
 * DATA FLOW:
 *   Input:  Synthetic SG26 strings and mock Express req/res/deps objects
 *   Output: Strict assertions on booleans, return objects, and HTTP responses
 *
 * CHANGE NOTES:
 *   - Created alongside sg26.ts and permitwiseRouteAuth.ts extraction.
 *
 * AI AGENT NOTES:
 *   - Keep tests free of live Firebase calls or network I/O.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { isValidSg26, normalizeSg26 } from '../sg26';
import {
  resolvePermitwiseRouteAuth,
  type PermitwiseRouteAuthResponse,
} from '../permitwiseRouteAuth';
import { isValidSg26 as feasibilityIsValidSg26 } from '../PermitFeasibilityService';
import { isValidSg26 as blockerIsValidSg26 } from '../StatutoryHardBlockerService';
import { isValidSg26 as opportunityIsValidSg26 } from '../OpportunityScoringService';
import { isValidSg26 as jobIsValidSg26 } from '../PermitwiseJobService';
import { isValidSg26 as hazardIsValidSg26 } from '../../spatial/EnvironmentalHazardService';

function createMockRes() {
  let statusCode: number | null = null;
  let body: unknown = null;
  const res: PermitwiseRouteAuthResponse = {
    status(code: number) {
      statusCode = code;
      return {
        json(payload: unknown) {
          body = payload;
          return res;
        },
      };
    },
  };
  return {
    res,
    getStatus: () => statusCode,
    getBody: () => body,
  };
}

describe('sg26 canonical helper and cross-service delegation', () => {
  it('normalizeSg26 trims and uppercases input', () => {
    assert.strictEqual(normalizeSg26('  c01600070000102900  '), 'C01600070000102900');
    assert.strictEqual(normalizeSg26(''), '');
  });

  it('isValidSg26 enforces 18-26 alphanumeric characters by default', () => {
    const len17 = 'C0160007000010290';
    const len18 = 'C01600070000102900';
    const len19 = 'C016000700001029000';
    const len20 = 'C0160007000010290000';
    const len21 = 'C01600070000102900000';
    const len26 = 'C0160007000010290000012345';
    const len27 = 'C01600070000102900000123456';

    assert.strictEqual(len17.length, 17);
    assert.strictEqual(len18.length, 18);
    assert.strictEqual(len20.length, 20);
    assert.strictEqual(len26.length, 26);
    assert.strictEqual(len27.length, 27);

    assert.strictEqual(isValidSg26(len17), false);
    assert.strictEqual(isValidSg26(len18), true);
    assert.strictEqual(isValidSg26(len19), true);
    assert.strictEqual(isValidSg26(len20), true);
    assert.strictEqual(isValidSg26(len21), true);
    assert.strictEqual(isValidSg26(len26), true);
    assert.strictEqual(isValidSg26(len27), false);
    assert.strictEqual(isValidSg26('  c01600070000102900  '), true);
    assert.strictEqual(isValidSg26('C016-0007-00001029-00'), false);
    assert.strictEqual(isValidSg26(null), false);
    assert.strictEqual(isValidSg26(undefined), false);
    assert.strictEqual(isValidSg26('WCGP-123'), false);
    assert.strictEqual(isValidSg26('WCGP-123', { allowDemoFixtureId: true }), true);
    assert.strictEqual(isValidSg26('  wcgp-99  ', { allowDemoFixtureId: true }), true);
  });

  it('PermitwiseJobService.isValidSg26 accepts 18-20 char SG26 codes and rejects <18 or >26', () => {
    assert.strictEqual(jobIsValidSg26('C0160007000010290'), false, '17 chars rejected');
    assert.strictEqual(jobIsValidSg26('C01600070000102900'), true, '18 chars accepted');
    assert.strictEqual(jobIsValidSg26('C016000700001029000'), true, '19 chars accepted');
    assert.strictEqual(jobIsValidSg26('C0160007000010290000'), true, '20 chars accepted');
    assert.strictEqual(jobIsValidSg26('C0160007000010290000012345'), true, '26 chars accepted');
    assert.strictEqual(jobIsValidSg26('C01600070000102900000123456'), false, '27 chars rejected');
  });

  it('OpportunityScoringService.isValidSg26 accepts WCGP-123 while the other four services reject it', () => {
    assert.strictEqual(opportunityIsValidSg26('WCGP-123'), true);
    assert.strictEqual(opportunityIsValidSg26('wcgp-456'), true);
    assert.strictEqual(feasibilityIsValidSg26('WCGP-123'), false);
    assert.strictEqual(blockerIsValidSg26('WCGP-123'), false);
    assert.strictEqual(jobIsValidSg26('WCGP-123'), false);
    assert.strictEqual(hazardIsValidSg26('WCGP-123'), false);
  });
});

describe('resolvePermitwiseRouteAuth', () => {
  it('reuses req.auth.decodedToken.uid without calling verifyToken', async () => {
    let verifyCalled = false;
    const mock = createMockRes();
    const result = await resolvePermitwiseRouteAuth(
      {
        auth: { decodedToken: { uid: 'middleware-user-1' } },
        headers: { authorization: 'Bearer should-not-be-checked' },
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

    assert.strictEqual(result.handled, false);
    assert.strictEqual(result.isAuthenticated, true);
    assert.strictEqual(result.uid, 'middleware-user-1');
    assert.strictEqual(verifyCalled, false);
    assert.strictEqual(mock.getStatus(), null);
  });

  it('required mode rejects missing or malformed Bearer token with 401 UNAUTHENTICATED', async () => {
    const mock = createMockRes();
    const result = await resolvePermitwiseRouteAuth(
      { headers: { authorization: 'Basic abc123' } },
      mock.res,
      { verifyToken: async () => ({ uid: 'u1' }) },
      {
        mode: 'required',
        includeSuccessField: true,
        messages: { missingToken: 'Missing Bearer token custom message' },
      }
    );

    assert.strictEqual(result.handled, true);
    assert.strictEqual(result.isAuthenticated, false);
    assert.strictEqual(mock.getStatus(), 401);
    assert.deepStrictEqual(mock.getBody(), {
      success: false,
      error: 'Missing Bearer token custom message',
      code: 'UNAUTHENTICATED',
    });
  });

  it('required mode supports capitalized Authorization header and adminApp fallback', async () => {
    const mock = createMockRes();
    const result = await resolvePermitwiseRouteAuth(
      { headers: { Authorization: 'Bearer valid-admin-token' } },
      mock.res,
      {
        adminApp: {
          auth: () => ({
            verifyIdToken: async (token: string) => {
              assert.strictEqual(token, 'valid-admin-token');
              return { uid: 'admin-verified-uid' };
            },
          }),
        },
      },
      { mode: 'required' }
    );

    assert.strictEqual(result.handled, false);
    assert.strictEqual(result.isAuthenticated, true);
    assert.strictEqual(result.uid, 'admin-verified-uid');
    assert.strictEqual(mock.getStatus(), null);
  });

  it('required mode returns 500 AUTH_PROVIDER_UNAVAILABLE by default when unconfigured, or custom 401 without success field', async () => {
    const defaultMock = createMockRes();
    const defaultRes = await resolvePermitwiseRouteAuth(
      { headers: { authorization: 'Bearer tok' } },
      defaultMock.res,
      undefined,
      { mode: 'required', includeSuccessField: true }
    );
    assert.strictEqual(defaultRes.handled, true);
    assert.strictEqual(defaultMock.getStatus(), 500);
    assert.strictEqual((defaultMock.getBody() as Record<string, unknown>).code, 'AUTH_PROVIDER_UNAVAILABLE');
    assert.strictEqual((defaultMock.getBody() as Record<string, unknown>).success, false);

    const consentMock = createMockRes();
    const consentRes = await resolvePermitwiseRouteAuth(
      { headers: { authorization: 'Bearer tok' } },
      consentMock.res,
      undefined,
      {
        mode: 'required',
        includeSuccessField: false,
        unconfiguredStatus: 401,
        unconfiguredCode: 'UNAUTHENTICATED',
        messages: { unconfigured: 'Authentication provider unconfigured' },
      }
    );
    assert.strictEqual(consentRes.handled, true);
    assert.strictEqual(consentMock.getStatus(), 401);
    assert.deepStrictEqual(consentMock.getBody(), {
      error: 'Authentication provider unconfigured',
      code: 'UNAUTHENTICATED',
    });
  });

  it('optional mode falls back to guest when token or auth provider is absent, but returns 401 when supplied token fails verification', async () => {
    const noTokenMock = createMockRes();
    const noTokenRes = await resolvePermitwiseRouteAuth(
      {},
      noTokenMock.res,
      undefined,
      { mode: 'optional' }
    );
    assert.strictEqual(noTokenRes.handled, false);
    assert.strictEqual(noTokenRes.isAuthenticated, false);
    assert.strictEqual(noTokenMock.getStatus(), null);

    const unconfiguredMock = createMockRes();
    const unconfiguredRes = await resolvePermitwiseRouteAuth(
      { headers: { authorization: 'Bearer some-token' } },
      unconfiguredMock.res,
      undefined,
      { mode: 'optional' }
    );
    assert.strictEqual(unconfiguredRes.handled, false);
    assert.strictEqual(unconfiguredRes.isAuthenticated, false);
    assert.strictEqual(unconfiguredMock.getStatus(), null);

    const badTokenMock = createMockRes();
    const badTokenRes = await resolvePermitwiseRouteAuth(
      { headers: { authorization: 'Bearer bad-token' } },
      badTokenMock.res,
      {
        verifyToken: async () => {
          throw new Error('expired');
        },
      },
      { mode: 'optional', includeSuccessField: true }
    );
    assert.strictEqual(badTokenRes.handled, true);
    assert.strictEqual(badTokenRes.isAuthenticated, false);
    assert.strictEqual(badTokenMock.getStatus(), 401);
    assert.deepStrictEqual(badTokenMock.getBody(), {
      success: false,
      error: 'Invalid or expired Bearer authentication token',
      code: 'UNAUTHENTICATED',
    });
  });
});
